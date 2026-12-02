//! The look of a presentation, so new slides or advice can match it: the theme's colors and fonts, the slide size,
//! the template's title and text styles and background, the pictures the template puts on slides (a logo, most often),
//! and the colors the text really uses. Each slide's layout and its own background go in its heading.

use std::collections::HashMap;

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;

use crate::ooxml::attribute;

/// The theme's color slots, as PowerPoint names them in its color menus
const SLOTS: [(&str, &str); 11] = [
    ("dk1", "dark 1"),
    ("lt1", "light 1"),
    ("dk2", "dark 2"),
    ("lt2", "light 2"),
    ("accent1", "accent 1"),
    ("accent2", "accent 2"),
    ("accent3", "accent 3"),
    ("accent4", "accent 4"),
    ("accent5", "accent 5"),
    ("accent6", "accent 6"),
    ("hlink", "hyperlink"),
];

/// English Metric Units in a centimeter, the unit of every size in the file
const EMU_PER_CM: f64 = 360_000.0;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum ColorRef {
    Rgb(String),
    // A theme slot, as text refers to it ("accent1", "tx1")
    Scheme(String),
}

#[derive(Default, Debug)]
struct TextProps {
    // In points
    size: Option<f64>,
    bold: bool,
    color: Option<ColorRef>,
    font: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Background {
    Color(ColorRef),
    Picture,
    Gradient,
}

#[derive(Debug)]
struct Picture {
    file: String,
    // Its box, in EMU
    x: i64,
    y: i64,
    width: i64,
    height: i64,
}

/// What a master, a layout or a slide says about its look
#[derive(Default, Debug)]
pub struct Look {
    pub name: Option<String>,
    title: Option<TextProps>,
    body: Option<TextProps>,
    background: Option<Background>,
    pictures: Vec<Picture>,
    // The color of every run of text that sets one
    run_colors: Vec<ColorRef>,
}

#[derive(Default)]
pub struct Theme {
    colors: Vec<(String, String)>,
    headings: Option<String>,
    body: Option<String>,
}

/// "tx1" is the first dark slot under another name, and so on
fn slot_of(value: &str) -> &str {
    match value {
        "tx1" => "dk1",
        "bg1" => "lt1",
        "tx2" => "dk2",
        "bg2" => "lt2",
        other => other,
    }
}

impl Theme {
    /// "accent 1 (#E87722)", or "#C00000" for a color of its own
    fn color(&self, color: &ColorRef) -> String {
        match color {
            ColorRef::Rgb(hex) => format!("#{hex}"),
            ColorRef::Scheme(value) => {
                let slot = slot_of(value);
                let label = SLOTS
                    .iter()
                    .find(|(name, _)| *name == slot)
                    .map_or(slot, |(_, label)| label);
                match self.colors.iter().find(|(name, _)| name == slot) {
                    Some((_, hex)) => format!("{label} (#{hex})"),
                    None => label.to_string(),
                }
            }
        }
    }

    /// "+mj-lt" is the theme's headings font, "+mn-lt" its body font
    fn font(&self, typeface: &str) -> String {
        match typeface {
            "+mj-lt" => self
                .headings
                .clone()
                .unwrap_or_else(|| "the headings font".into()),
            "+mn-lt" => self.body.clone().unwrap_or_else(|| "the body font".into()),
            other => other.to_string(),
        }
    }

    fn props(&self, props: &TextProps) -> Option<String> {
        let mut parts = Vec::new();
        if let Some(size) = props.size {
            parts.push(format!("{} pt", trim_number(size)));
        }
        if props.bold {
            parts.push("bold".into());
        }
        if let Some(color) = &props.color {
            parts.push(self.color(color));
        }
        if let Some(font) = &props.font {
            parts.push(self.font(font));
        }
        (!parts.is_empty()).then(|| parts.join(", "))
    }

    fn background(&self, background: &Background) -> String {
        match background {
            Background::Color(color) => self.color(color),
            Background::Picture => "a picture".into(),
            Background::Gradient => "a gradient".into(),
        }
    }
}

fn trim_number(value: f64) -> String {
    let rounded = (value * 10.0).round() / 10.0;
    if rounded.fract() == 0.0 {
        format!("{}", rounded as i64)
    } else {
        format!("{rounded}")
    }
}

/// An attribute in the relationships namespace ("r:embed"), whatever prefix the file gives it
fn relationship_attribute(element: &BytesStart, local: &str) -> Option<String> {
    element
        .attributes()
        .with_checks(false)
        .flatten()
        .find(|a| {
            let key: &str = a.key.as_ref();
            key.contains(':') && crate::ooxml::local(key) == local
        })
        .and_then(|a| {
            a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                .ok()
                .map(|v| v.into_owned())
        })
}

fn number(element: &BytesStart, name: &str) -> Option<i64> {
    attribute(element, name).and_then(|v| v.parse().ok())
}

pub fn read_theme(xml: &str) -> Theme {
    let mut theme = Theme::default();
    let mut reader = Reader::from_str(xml);
    let mut slot: Option<String> = None;
    let mut fonts: Option<bool> = None;
    while let Ok(event) = reader.read_event() {
        match &event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => {
                let name = e.local_name();
                let name: &str = name.as_ref();
                match name {
                    _ if SLOTS.iter().any(|(slot, _)| *slot == name) => {
                        slot = Some(name.to_string())
                    }
                    "majorFont" => fonts = Some(true),
                    "minorFont" => fonts = Some(false),
                    "srgbClr" | "sysClr" => {
                        let value = if name == "srgbClr" {
                            attribute(e, "val")
                        } else {
                            attribute(e, "lastClr")
                        };
                        if let (Some(slot), Some(value)) = (slot.take(), value) {
                            theme.colors.push((slot, value.to_uppercase()));
                        }
                    }
                    "latin" => {
                        let font = attribute(e, "typeface").filter(|f| !f.is_empty());
                        match fonts {
                            Some(true) if theme.headings.is_none() => theme.headings = font,
                            Some(false) if theme.body.is_none() => theme.body = font,
                            _ => {}
                        }
                    }
                    _ => {}
                }
            }
            Event::End(e) => {
                let name = e.local_name();
                if matches!(name.as_ref(), "majorFont" | "minorFont") {
                    fonts = None;
                }
            }
            _ => {}
        }
    }
    theme
}

/// Reads the inside of an element already started (depth 1) up to its end, calling `each` for every element in it
fn walk(reader: &mut Reader<&[u8]>, mut each: impl FnMut(&BytesStart, bool)) {
    let mut depth = 1;
    while let Ok(event) = reader.read_event() {
        match &event {
            Event::Eof => return,
            Event::Start(e) => {
                depth += 1;
                each(e, true);
            }
            Event::Empty(e) => each(e, false),
            Event::End(_) => {
                depth -= 1;
                if depth == 0 {
                    return;
                }
            }
            _ => {}
        }
    }
}

/// A run's or a level's text properties: size and bold from its attributes, the color of its fill and its font
fn props_of(reader: &mut Reader<&[u8]>, start: &BytesStart, empty: bool) -> TextProps {
    let mut props = TextProps {
        size: number(start, "sz").map(|hundredths| hundredths as f64 / 100.0),
        bold: matches!(attribute(start, "b").as_deref(), Some("1" | "true")),
        ..TextProps::default()
    };
    if empty {
        return props;
    }
    let mut in_fill = false;
    walk(reader, |e, _| {
        let name = e.local_name();
        match name.as_ref() {
            "solidFill" => in_fill = true,
            // A highlight or an outline has a fill of its own: only the first fill is the text's
            "highlight" | "ln" => in_fill = false,
            "srgbClr" if in_fill && props.color.is_none() => {
                props.color = attribute(e, "val").map(|v| ColorRef::Rgb(v.to_uppercase()));
            }
            "schemeClr" if in_fill && props.color.is_none() => {
                props.color = attribute(e, "val").map(ColorRef::Scheme);
            }
            "latin" if props.font.is_none() => {
                props.font = attribute(e, "typeface").filter(|f| !f.is_empty())
            }
            _ => {}
        }
    });
    props
}

fn background_of(reader: &mut Reader<&[u8]>) -> Option<Background> {
    let mut background = None;
    walk(reader, |e, _| {
        let name = e.local_name();
        match name.as_ref() {
            "blipFill" => background = Some(Background::Picture),
            "gradFill" if background.is_none() => background = Some(Background::Gradient),
            "srgbClr" if background.is_none() => {
                background =
                    attribute(e, "val").map(|v| Background::Color(ColorRef::Rgb(v.to_uppercase())));
            }
            "schemeClr" if background.is_none() => {
                background = attribute(e, "val").map(|v| Background::Color(ColorRef::Scheme(v)));
            }
            _ => {}
        }
    });
    background
}

/// A picture's file (by its relationship id, resolved later) and its box
fn picture_of(reader: &mut Reader<&[u8]>) -> Option<(String, [i64; 4])> {
    let (mut embed, mut place, mut size) = (None, None, None);
    walk(reader, |e, _| {
        let name = e.local_name();
        match name.as_ref() {
            "blip" if embed.is_none() => embed = relationship_attribute(e, "embed"),
            "off" if place.is_none() => place = number(e, "x").zip(number(e, "y")),
            // Extension lists have "ext" elements too, without a size
            "ext" if size.is_none() => size = number(e, "cx").zip(number(e, "cy")),
            _ => {}
        }
    });
    let ((x, y), (width, height)) = (place?, size?);
    Some((embed?, [x, y, width, height]))
}

/// What a master, a layout or a slide says about its look. files: its relationships, to name its pictures' files.
pub fn look_of(xml: &str, files: &HashMap<String, (String, String)>) -> Look {
    let mut look = Look::default();
    let mut reader = Reader::from_str(xml);
    // Inside the template's title or text styles, and at their first level
    let mut section: Option<bool> = None;
    let mut first_level = false;
    while let Ok(event) = reader.read_event() {
        let (element, empty) = match &event {
            Event::Eof => break,
            Event::Start(e) => (e.clone(), false),
            Event::Empty(e) => (e.clone(), true),
            Event::End(e) => {
                let name = e.local_name();
                match name.as_ref() {
                    "titleStyle" | "bodyStyle" => section = None,
                    "lvl1pPr" => first_level = false,
                    _ => {}
                }
                continue;
            }
            _ => continue,
        };
        let name = element.local_name();
        match name.as_ref() {
            "cSld" => look.name = attribute(&element, "name").filter(|n| !n.is_empty()),
            "bg" if !empty => look.background = background_of(&mut reader),
            "titleStyle" if !empty => section = Some(true),
            "bodyStyle" if !empty => section = Some(false),
            "lvl1pPr" if !empty => first_level = true,
            "defRPr" if first_level => {
                let props = props_of(&mut reader, &element, empty);
                match section {
                    Some(true) if look.title.is_none() => look.title = Some(props),
                    Some(false) if look.body.is_none() => look.body = Some(props),
                    _ => {}
                }
            }
            "rPr" => {
                if let Some(color) = props_of(&mut reader, &element, empty).color {
                    look.run_colors.push(color);
                }
            }
            "pic" if !empty => {
                if let Some((embed, [x, y, width, height])) = picture_of(&mut reader) {
                    if let Some((_, target)) = files.get(&embed) {
                        let file = target.rsplit('/').next().unwrap_or(target).to_string();
                        look.pictures.push(Picture {
                            file,
                            x,
                            y,
                            width,
                            height,
                        });
                    }
                }
            }
            _ => {}
        }
    }
    look
}

/// "top right", "center": where a box sits on the slide, by its middle
fn place(picture: &Picture, slide: (i64, i64)) -> String {
    let across = (picture.x + picture.width / 2) as f64 / slide.0.max(1) as f64;
    let down = (picture.y + picture.height / 2) as f64 / slide.1.max(1) as f64;
    let vertical = if down < 0.33 {
        "top"
    } else if down > 0.66 {
        "bottom"
    } else {
        "middle"
    };
    let horizontal = if across < 0.33 {
        "left"
    } else if across > 0.66 {
        "right"
    } else {
        "center"
    };
    match (vertical, horizontal) {
        ("middle", "center") => "center".into(),
        (vertical, horizontal) => format!("{vertical} {horizontal}"),
    }
}

fn picture_line(picture: &Picture, slide: (i64, i64)) -> String {
    format!(
        "picture \"{}\", {}, {} × {} cm",
        picture.file,
        place(picture, slide),
        trim_number(picture.width as f64 / EMU_PER_CM),
        trim_number(picture.height as f64 / EMU_PER_CM)
    )
}

/// The slide size from the presentation part, in EMU
pub fn slide_size(presentation: &str) -> Option<(i64, i64)> {
    let mut reader = Reader::from_str(presentation);
    while let Ok(event) = reader.read_event() {
        match &event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) if e.local_name().as_ref() == "sldSz" => {
                return number(e, "cx").zip(number(e, "cy"));
            }
            _ => {}
        }
    }
    None
}

fn ratio((width, height): (i64, i64)) -> String {
    let value = width as f64 / height.max(1) as f64;
    let name = [
        (16.0 / 9.0, "16:9"),
        (4.0 / 3.0, "4:3"),
        (16.0 / 10.0, "16:10"),
    ]
    .iter()
    .find(|(r, _)| (value - r).abs() < 0.02)
    .map(|(_, name)| *name);
    let size = format!(
        "{} × {} cm",
        trim_number(width as f64 / EMU_PER_CM),
        trim_number(height as f64 / EMU_PER_CM)
    );
    name.map_or(size.clone(), |name| format!("{name}, {size}"))
}

/// A slide's look for its heading: its layout's name and its own background, when it has one
pub fn slide_heading(slide: &Look, layout: Option<&Look>, theme: &Theme) -> String {
    let mut parts = Vec::new();
    if let Some(name) = layout.and_then(|l| l.name.as_deref()) {
        parts.push(format!("layout \"{name}\""));
    }
    if let Some(background) = &slide.background {
        parts.push(format!("background {}", theme.background(background)));
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!(" ({})", parts.join(", "))
    }
}

/// The style block that heads the presentation's text
pub fn style_block(
    theme: &Theme,
    size: Option<(i64, i64)>,
    master: Option<&Look>,
    layouts: &[&Look],
    slides: &[&Look],
) -> String {
    let mut lines = Vec::new();
    if let Some(size) = size {
        lines.push(format!("Slide size: {}", ratio(size)));
    }
    if !theme.colors.is_empty() {
        let colors: Vec<String> = SLOTS
            .iter()
            .filter_map(|(slot, label)| {
                theme
                    .colors
                    .iter()
                    .find(|(name, _)| name == slot)
                    .map(|(_, hex)| format!("{label} #{hex}"))
            })
            .collect();
        lines.push(format!("Theme colors: {}", colors.join(", ")));
    }
    match (&theme.headings, &theme.body) {
        (Some(headings), Some(body)) => {
            lines.push(format!("Theme fonts: headings {headings}, body {body}"))
        }
        (Some(font), None) | (None, Some(font)) => lines.push(format!("Theme font: {font}")),
        (None, None) => {}
    }
    if let Some(master) = master {
        if let Some(title) = master.title.as_ref().and_then(|p| theme.props(p)) {
            lines.push(format!("Template titles: {title}"));
        }
        if let Some(body) = master.body.as_ref().and_then(|p| theme.props(p)) {
            lines.push(format!("Template text: {body}"));
        }
        if let Some(background) = &master.background {
            lines.push(format!(
                "Template background: {}",
                theme.background(background)
            ));
        }
        let slide = size.unwrap_or((1, 1));
        for picture in &master.pictures {
            lines.push(format!(
                "On every slide, from the template: {}",
                picture_line(picture, slide)
            ));
        }
        for layout in layouts {
            for picture in &layout.pictures {
                let name = layout.name.as_deref().unwrap_or("untitled");
                lines.push(format!(
                    "On slides with the layout \"{name}\": {}",
                    picture_line(picture, slide)
                ));
            }
        }
    }
    // The colors the text sets itself, most used first: what the deck really uses beyond the template
    let mut counts: HashMap<&ColorRef, usize> = HashMap::new();
    for color in slides.iter().flat_map(|s| s.run_colors.iter()) {
        *counts.entry(color).or_default() += 1;
    }
    let mut used: Vec<(&ColorRef, usize)> = counts.into_iter().collect();
    used.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| theme.color(a.0).cmp(&theme.color(b.0)))
    });
    if !used.is_empty() {
        let listed: Vec<String> = used
            .iter()
            .take(6)
            .map(|(color, n)| format!("{} ×{n}", theme.color(color)))
            .collect();
        lines.push(format!("Colors the text uses: {}", listed.join(", ")));
    }
    if lines.is_empty() {
        return String::new();
    }
    format!("Style of the presentation\n{}\n", lines.join("\n"))
}
