//! New versions of an attached presentation: slides added with the file's own layouts, text changed where it is,
//! slides deleted or moved. Every other part (pictures, template, animations) is copied as it was, so the version
//! looks like the original.

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Write};
use std::ops::Range;

use base64::Engine;
use quick_xml::escape::{escape, unescape};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use super::style::slide_size;
use super::{
    presentation_text, relationship_id, relationships, relationships_of, target_of, Relationships,
    MAX_ATTACHED_TEXT, MAX_FILE_BYTES, MAX_PART_BYTES, PRESENTATION, PRESENTATION_RELS,
};
use crate::ooxml::{attribute, read_part};

const CONTENT_TYPES: &str = "[Content_Types].xml";
const RELATIONSHIPS_NS: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SLIDE_TYPE: &str = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
/// The size PowerPoint gives a new 16:9 deck, for a file that doesn't say its own
const WIDE: (i64, i64) = (12_192_000, 6_858_000);

#[derive(Deserialize, Debug, Clone)]
pub struct TextRun {
    text: String,
    bold: bool,
}

/// How a paragraph of a new slide starts
#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Mark {
    None,
    Bullet,
    Number,
}

#[derive(Deserialize, Debug, Clone)]
pub struct NewParagraph {
    runs: Vec<TextRun>,
    level: u8,
    bullet: Mark,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum SlideKind {
    Cover,
    Section,
    Content,
}

#[derive(Deserialize, Debug, Clone)]
pub struct NewSlide {
    kind: SlideKind,
    title: String,
    subtitle: String,
    paragraphs: Vec<NewParagraph>,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Replacement {
    search: String,
    replace: String,
}

/// Slides are named by their number in the version the changes start from, whatever the changes before did
#[derive(Deserialize, Debug, Clone)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum SlideEdit {
    /// after: 0 for the beginning, None for the end. like: a slide whose layout the new ones take.
    Add {
        after: Option<usize>,
        like: Option<usize>,
        slides: Vec<NewSlide>,
    },
    Edit {
        slide: usize,
        replacements: Vec<Replacement>,
    },
    Delete {
        slides: Vec<usize>,
    },
    /// to: the place it takes
    Move {
        slide: usize,
        to: usize,
    },
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SlideEditError {
    Damaged,
    NoSlide {
        slide: usize,
    },
    /// Nothing could be changed: the text to replace wasn't anywhere
    TextMissing {
        slide: usize,
        text: String,
    },
}

use SlideEditError::{Damaged, NoSlide};

/// Text to replace that wasn't on its slide nor in its notes; the rest of the changes are made
#[derive(Serialize, Debug, PartialEq)]
pub struct Missing {
    slide: usize,
    text: String,
}

#[derive(Serialize, Debug)]
pub struct PresentationVersion {
    presentation: String,
    text: String,
    missing: Vec<Missing>,
}

type Zip<'a> = ZipArchive<Cursor<&'a [u8]>>;

/// The file being changed: what was written apart from the zip, and the parts that go
struct Package<'a> {
    zip: Zip<'a>,
    written: HashMap<String, String>,
    removed: HashSet<String>,
}

impl Package<'_> {
    fn part(&mut self, name: &str) -> Result<Option<String>, SlideEditError> {
        if let Some(xml) = self.written.get(name) {
            return Ok(Some(xml.clone()));
        }
        read_part(&mut self.zip, name, MAX_PART_BYTES).map_err(|_| Damaged)
    }

    fn required(&mut self, name: &str) -> Result<String, SlideEditError> {
        self.part(name)?.ok_or(Damaged)
    }

    fn write(&mut self, name: &str, xml: String) {
        self.written.insert(name.to_string(), xml);
    }
}

/// An element in a part's text: where it is, its name as written ("p:sldIdLst") and how deep (the root is 0)
struct Element {
    range: Range<usize>,
    name: String,
    depth: usize,
}

/// The elements with that local name, in order; one inside another of the same name isn't listed apart
fn elements(xml: &str, local: &str) -> Result<Vec<Element>, SlideEditError> {
    let mut reader = Reader::from_str(xml);
    let mut found = Vec::new();
    let mut depth = 0;
    let mut open: Option<(usize, usize, String)> = None;
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event().map_err(|_| Damaged)? {
            Event::Eof => break,
            Event::Start(e) => {
                if open.is_none() && e.local_name().as_ref() == local {
                    open = Some((start, depth, e.name().as_ref().to_string()));
                }
                depth += 1;
            }
            Event::Empty(e) => {
                if open.is_none() && e.local_name().as_ref() == local {
                    let end = reader.buffer_position() as usize;
                    let name = e.name().as_ref().to_string();
                    found.push(Element {
                        range: start..end,
                        name,
                        depth,
                    });
                }
            }
            Event::End(_) => {
                depth = depth.saturating_sub(1);
                if let Some((begin, at, name)) = open.take() {
                    if at == depth {
                        let end = reader.buffer_position() as usize;
                        found.push(Element {
                            range: begin..end,
                            name,
                            depth,
                        });
                    } else {
                        open = Some((begin, at, name));
                    }
                }
            }
            _ => {}
        }
    }
    Ok(found)
}

/// An element's opening tag, to read its attributes
fn start_of(raw: &str) -> Option<BytesStart<'static>> {
    let mut reader = Reader::from_str(raw);
    loop {
        match reader.read_event().ok()? {
            Event::Start(e) | Event::Empty(e) => return Some(e.into_owned()),
            Event::Eof => return None,
            _ => {}
        }
    }
}

/// "p:sldIdLst" → "p:"
fn prefix(name: &str) -> &str {
    name.rfind(':').map_or("", |at| &name[..=at])
}

/// Each change replaces a range of the text; an empty range inserts there
fn splice(xml: &str, mut changes: Vec<(Range<usize>, String)>) -> String {
    changes.sort_by_key(|(range, _)| std::cmp::Reverse((range.start, range.end)));
    let mut out = xml.to_string();
    for (range, text) in changes {
        out.replace_range(range, &text);
    }
    out
}

/// Text for the XML: escaped, and without the control characters XML can't hold
fn xml_text(text: &str) -> String {
    let clean: String = text
        .chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .collect();
    escape(clean.as_str()).into_owned()
}

fn normalized(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A slide in the presentation's list: its element as written, its id and the relationship to its part
struct Listed {
    raw: String,
    id: u32,
    rel: String,
    part: String,
}

/// The list of slides (absent in a file without any) and the slides in it, in the order they're shown and numbered
fn listed_slides(
    presentation: &str,
    targets: &Relationships,
) -> Result<(Option<Element>, Vec<Listed>), SlideEditError> {
    let list = elements(presentation, "sldIdLst")?
        .into_iter()
        .find(|e| e.depth == 1);
    let mut slides = Vec::new();
    if let Some(list) = &list {
        let inner = &presentation[list.range.clone()];
        for item in elements(inner, "sldId")? {
            let raw = inner[item.range].to_string();
            let start = start_of(&raw).ok_or(Damaged)?;
            let id = attribute(&start, "id")
                .and_then(|v| v.parse().ok())
                .ok_or(Damaged)?;
            let rel = relationship_id(&start).ok_or(Damaged)?;
            // As when reading it: a slide whose part isn't there has no number
            if let Some((_, part)) = targets.get(&rel) {
                let part = part.clone();
                slides.push(Listed { raw, id, rel, part });
            }
        }
    }
    Ok((list, slides))
}

struct Placeholder {
    kind: String,
    idx: Option<String>,
}

struct Layout {
    part: String,
    kind: String,
    placeholders: Vec<Placeholder>,
}

impl Layout {
    fn find(&self, kinds: &[&str]) -> Option<&Placeholder> {
        kinds
            .iter()
            .find_map(|kind| self.placeholders.iter().find(|p| p.kind == *kind))
    }

    fn title(&self) -> Option<&Placeholder> {
        self.find(&["title", "ctrTitle"])
    }

    fn body(&self, kind: SlideKind) -> Option<&Placeholder> {
        if kind == SlideKind::Cover {
            self.find(&["subTitle", "body", "obj"])
        } else {
            self.find(&["body", "obj", "subTitle"])
        }
    }
}

fn layout_at(package: &mut Package, part: &str) -> Option<Layout> {
    let xml = package.part(part).ok().flatten()?;
    let mut reader = Reader::from_str(&xml);
    let mut layout = Layout {
        part: part.to_string(),
        kind: "cust".into(),
        placeholders: Vec::new(),
    };
    loop {
        match reader.read_event().ok()? {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                "sldLayout" => layout.kind = attribute(&e, "type").unwrap_or_else(|| "cust".into()),
                "ph" => layout.placeholders.push(Placeholder {
                    // A placeholder without a type is one for content
                    kind: attribute(&e, "type").unwrap_or_else(|| "obj".into()),
                    idx: attribute(&e, "idx"),
                }),
                _ => {}
            },
            _ => {}
        }
    }
    Some(layout)
}

/// "slideLayout10.xml" after "slideLayout9.xml"
fn natural(part: &str) -> (usize, &str) {
    (part.len(), part)
}

/// The layouts of every master, in the masters' and the layouts' order
fn layouts_of(package: &mut Package, targets: &Relationships) -> Vec<Layout> {
    let mut masters: Vec<String> = targets
        .values()
        .filter(|(kind, _)| kind.ends_with("/slideMaster"))
        .map(|(_, part)| part.clone())
        .collect();
    masters.sort_by(|a, b| natural(a).cmp(&natural(b)));
    let mut layouts = Vec::new();
    for master in masters {
        let mut parts: Vec<String> = relationships_of(&mut package.zip, &master)
            .into_values()
            .filter(|(kind, _)| kind.ends_with("/slideLayout"))
            .map(|(_, part)| part)
            .collect();
        parts.sort_by(|a, b| natural(a).cmp(&natural(b)));
        layouts.extend(parts.iter().filter_map(|part| layout_at(package, part)));
    }
    layouts
}

/// The template's layout made for that kind of slide, else one with a title and room for the text, else the first
fn pick_layout(layouts: &[Layout], slide: &NewSlide) -> Option<usize> {
    let has_body = !slide.paragraphs.is_empty() || !slide.subtitle.is_empty();
    let kinds: &[&str] = match slide.kind {
        SlideKind::Cover => &["title"],
        SlideKind::Section => &["secHead", "title"],
        SlideKind::Content if has_body => &["obj", "tx", "twoObj"],
        SlideKind::Content => &["titleOnly", "obj", "tx"],
    };
    kinds
        .iter()
        .find_map(|kind| layouts.iter().position(|l| l.kind == *kind))
        .or_else(|| {
            layouts
                .iter()
                .position(|l| l.title().is_some() && (!has_body || l.body(slide.kind).is_some()))
        })
        .or(if layouts.is_empty() { None } else { Some(0) })
}

fn run_xml(run: &TextRun, size: Option<u32>) -> String {
    let size = size.map(|s| format!(r#" sz="{s}""#)).unwrap_or_default();
    let bold = if run.bold { r#" b="1""# } else { "" };
    let properties = if size.is_empty() && bold.is_empty() {
        String::new()
    } else {
        format!("<a:rPr{size}{bold}/>")
    };
    format!("<a:r>{properties}<a:t>{}</a:t></a:r>", xml_text(&run.text))
}

/// A paragraph of a new slide. In a box of its own nothing draws the bullets, so they're drawn here.
fn paragraph_xml(paragraph: &NewParagraph, in_box: bool) -> String {
    let level = paragraph.level.min(8);
    let lvl = if level > 0 {
        format!(r#" lvl="{level}""#)
    } else {
        String::new()
    };
    let indent = 285_750 * (i64::from(level) + 1);
    let properties = match (paragraph.bullet, in_box) {
        (Mark::None, _) => r#"<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>"#.to_string(),
        (Mark::Bullet, false) if level == 0 => String::new(),
        (Mark::Bullet, false) => format!("<a:pPr{lvl}/>"),
        (Mark::Number, false) => {
            format!(r#"<a:pPr{lvl}><a:buAutoNum type="arabicPeriod"/></a:pPr>"#)
        }
        (Mark::Bullet, true) => format!(
            r#"<a:pPr{lvl} marL="{indent}" indent="-285750"><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>"#
        ),
        (Mark::Number, true) => format!(
            r#"<a:pPr{lvl} marL="{indent}" indent="-285750"><a:buAutoNum type="arabicPeriod"/></a:pPr>"#
        ),
    };
    let runs: String = paragraph.runs.iter().map(|r| run_xml(r, None)).collect();
    format!("<a:p>{properties}{runs}</a:p>")
}

fn plain(text: &str) -> NewParagraph {
    NewParagraph {
        runs: vec![TextRun {
            text: text.to_string(),
            bold: false,
        }],
        level: 0,
        bullet: Mark::None,
    }
}

fn placeholder_shape(id: usize, name: &str, placeholder: &Placeholder, paragraphs: &str) -> String {
    let kind = if placeholder.kind == "obj" {
        String::new()
    } else {
        format!(r#" type="{}""#, xml_text(&placeholder.kind))
    };
    let idx = placeholder
        .idx
        .as_ref()
        .map(|idx| format!(r#" idx="{}""#, xml_text(idx)))
        .unwrap_or_default();
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph{kind}{idx}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paragraphs}</p:txBody></p:sp>"#
    )
}

/// A box of its own, for a layout without the placeholder; x, y, width and height as parts of the slide
fn text_box(id: usize, (cx, cy): (i64, i64), place: [f64; 4], paragraphs: &str) -> String {
    let [x, y, w, h] = place;
    let (x, w) = ((cx as f64 * x) as i64, (cx as f64 * w) as i64);
    let (y, h) = ((cy as f64 * y) as i64, (cy as f64 * h) as i64);
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="TextBox {id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>{paragraphs}</p:txBody></p:sp>"#
    )
}

/// A new slide: its title and text in the layout's placeholders, which give them the template's fonts and colors
fn slide_xml(layout: Option<&Layout>, slide: &NewSlide, size: (i64, i64)) -> String {
    let mut shapes = String::new();
    if !slide.title.is_empty() {
        match layout.and_then(Layout::title) {
            Some(placeholder) => {
                let paragraph = paragraph_xml(&plain(&slide.title), false);
                shapes.push_str(&placeholder_shape(2, "Title 1", placeholder, &paragraph));
            }
            None => {
                let run = TextRun {
                    text: slide.title.clone(),
                    bold: true,
                };
                let paragraph = format!("<a:p>{}</a:p>", run_xml(&run, Some(3200)));
                shapes.push_str(&text_box(2, size, [0.06, 0.05, 0.88, 0.15], &paragraph));
            }
        }
    }
    let mut body = Vec::new();
    if !slide.subtitle.is_empty() {
        body.push(plain(&slide.subtitle));
    }
    body.extend(slide.paragraphs.iter().cloned());
    if !body.is_empty() {
        match layout.and_then(|l| l.body(slide.kind)) {
            Some(placeholder) => {
                let paragraphs: String = body.iter().map(|p| paragraph_xml(p, false)).collect();
                shapes.push_str(&placeholder_shape(3, "Content 2", placeholder, &paragraphs));
            }
            None => {
                let paragraphs: String = body.iter().map(|p| paragraph_xml(p, true)).collect();
                shapes.push_str(&text_box(3, size, [0.06, 0.24, 0.88, 0.68], &paragraphs));
            }
        }
    }
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="{RELATIONSHIPS_NS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>{shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#
    )
}

/// A relationship target from the slides' folder: layouts live beside it under ppt/
fn from_slides(part: &str) -> String {
    match part.strip_prefix("ppt/") {
        Some(rest) => format!("../{rest}"),
        None => format!("/{part}"),
    }
}

/// A slide the changes add, by its id in the list and its relationship from the presentation
struct NewPart {
    id: u32,
    rel: String,
    part: String,
}

/// Ids nothing in the file uses yet
struct FreshIds {
    slide: u32,
    rel: u32,
    file: u32,
}

impl FreshIds {
    fn new(zip: &Zip, slides: &[Listed], targets: &Relationships) -> Self {
        // Slide ids start at 256
        let slide = slides
            .iter()
            .map(|s| s.id + 1)
            .max()
            .unwrap_or(256)
            .max(256);
        let number = |text: &str, prefix: &str, suffix: &str| -> Option<u32> {
            text.strip_prefix(prefix)?
                .strip_suffix(suffix)?
                .parse()
                .ok()
        };
        let rel = targets
            .keys()
            .filter_map(|id| number(id, "rId", ""))
            .max()
            .unwrap_or(0)
            + 1;
        let file = zip
            .file_names()
            .flatten()
            .filter_map(|name| number(&name, "ppt/slides/slide", ".xml"))
            .max()
            .unwrap_or(0)
            + 1;
        FreshIds { slide, rel, file }
    }

    fn next(&mut self) -> (u32, String, u32) {
        let ids = (self.slide, format!("rId{}", self.rel), self.file);
        self.slide += 1;
        self.rel += 1;
        self.file += 1;
        ids
    }
}

fn add_slide(
    package: &mut Package,
    layout: Option<&Layout>,
    slide: &NewSlide,
    size: (i64, i64),
    ids: &mut FreshIds,
) -> NewPart {
    let (id, rel, file) = ids.next();
    let part = format!("ppt/slides/slide{file}.xml");
    package.write(&part, slide_xml(layout, slide, size));
    let link = layout
        .map(|l| {
            format!(
                r#"<Relationship Id="rId1" Type="{RELATIONSHIPS_NS}/slideLayout" Target="{}"/>"#,
                xml_text(&from_slides(&l.part))
            )
        })
        .unwrap_or_default();
    package.write(
        &format!("ppt/slides/_rels/slide{file}.xml.rels"),
        format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{link}</Relationships>"#
        ),
    );
    NewPart { id, rel, part }
}

/// A paragraph of a slide as found in its XML: where it is, its text, and what a rewritten one keeps of its format
struct Paragraph {
    range: Range<usize>,
    name: String,
    // The text box it's in, so a change of several lines stays in one
    body: usize,
    text: String,
    // Each run's text and where it is, to change it without touching its format
    runs: Vec<(Range<usize>, String)>,
    properties: Option<String>,
    run_properties: Option<String>,
    end: Option<String>,
}

fn paragraph_of(xml: &str, element: Element, body: usize) -> Result<Paragraph, SlideEditError> {
    let offset = element.range.start;
    let slice = &xml[element.range.clone()];
    let mut paragraph = Paragraph {
        range: element.range,
        name: element.name,
        body,
        text: String::new(),
        runs: Vec::new(),
        properties: None,
        run_properties: None,
        end: None,
    };
    let mut reader = Reader::from_str(slice);
    let mut depth = 0;
    let mut text_start = None;
    let mut capture: Option<(usize, usize, String)> = None;
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader.read_event().map_err(|_| Damaged)?;
        let end = reader.buffer_position() as usize;
        let keep = |paragraph: &mut Paragraph, local: &str, raw: &str| {
            let slot = match local {
                "pPr" => &mut paragraph.properties,
                "rPr" => &mut paragraph.run_properties,
                _ => &mut paragraph.end,
            };
            if slot.is_none() {
                *slot = Some(raw.to_string());
            }
        };
        match &event {
            Event::Eof => break,
            Event::Start(e) => {
                let local = e.local_name().as_ref().to_string();
                match local.as_str() {
                    "t" => text_start = Some(end),
                    "pPr" | "rPr" | "endParaRPr" if capture.is_none() => {
                        capture = Some((start, depth, local))
                    }
                    _ => {}
                }
                depth += 1;
            }
            Event::Empty(e) => match e.local_name().as_ref() {
                local @ ("pPr" | "rPr" | "endParaRPr") => {
                    keep(&mut paragraph, local, &slice[start..end])
                }
                "br" => paragraph.text.push(' '),
                _ => {}
            },
            Event::End(e) => {
                depth -= 1;
                if e.local_name().as_ref() == "t" {
                    if let Some(from) = text_start.take() {
                        let text = unescape(&slice[from..start])
                            .map_err(|_| Damaged)?
                            .into_owned();
                        paragraph.text.push_str(&text);
                        paragraph.runs.push((offset + from..offset + start, text));
                    }
                }
                if let Some((from, at, local)) = capture.take() {
                    if at == depth {
                        keep(&mut paragraph, &local, &slice[from..end]);
                    } else {
                        capture = Some((from, at, local));
                    }
                }
            }
            _ => {}
        }
    }
    Ok(paragraph)
}

fn paragraphs_of(xml: &str) -> Result<Vec<Paragraph>, SlideEditError> {
    let bodies = elements(xml, "txBody")?;
    elements(xml, "p")?
        .into_iter()
        .map(|element| {
            let body = bodies
                .iter()
                .position(|b| {
                    b.range.start <= element.range.start && element.range.end <= b.range.end
                })
                .unwrap_or(usize::MAX);
            paragraph_of(xml, element, body)
        })
        .collect()
}

/// The paragraph with new text in one run, with the format its first run had
fn rewritten(paragraph: &Paragraph, text: &str) -> String {
    let name = &paragraph.name;
    let p = prefix(name);
    let run = if text.is_empty() {
        String::new()
    } else {
        format!(
            "<{p}r>{}<{p}t>{}</{p}t></{p}r>",
            paragraph.run_properties.as_deref().unwrap_or_default(),
            xml_text(text)
        )
    };
    format!(
        "<{name}>{}{run}{}</{name}>",
        paragraph.properties.as_deref().unwrap_or_default(),
        paragraph.end.as_deref().unwrap_or_default()
    )
}

/// The part with one replacement made, or None when its text isn't there. One line inside one run changes only
/// that run; otherwise the paragraphs are written again with the format of their first run.
fn replaced(xml: &str, replacement: &Replacement) -> Result<Option<String>, SlideEditError> {
    let search: Vec<String> = replacement
        .search
        .lines()
        .map(normalized)
        .filter(|l| !l.is_empty())
        .collect();
    let replace: Vec<String> = replacement
        .replace
        .lines()
        .map(normalized)
        .filter(|l| !l.is_empty())
        .collect();
    if search.is_empty() {
        return Ok(None);
    }
    let paragraphs = paragraphs_of(xml)?;
    if search.len() == 1 && replace.len() == 1 {
        let needle = replacement.search.trim();
        let new = replacement.replace.trim();
        for paragraph in &paragraphs {
            for (range, text) in &paragraph.runs {
                if text.contains(needle) {
                    let changed = xml_text(&text.replacen(needle, new, 1));
                    return Ok(Some(splice(xml, vec![(range.clone(), changed)])));
                }
            }
        }
    }
    let texts: Vec<(usize, String)> = paragraphs
        .iter()
        .enumerate()
        .map(|(i, p)| (i, normalized(&p.text)))
        .filter(|(_, text)| !text.is_empty())
        .collect();
    let n = search.len();
    let fits = |start: usize| -> Option<(String, String)> {
        let found = texts.get(start..start + n)?;
        let body = paragraphs[found[0].0].body;
        if found.iter().any(|(i, _)| paragraphs[*i].body != body) {
            return None;
        }
        if n == 1 {
            let text = &found[0].1;
            let at = text.find(&search[0])?;
            return Some((
                text[..at].to_string(),
                text[at + search[0].len()..].to_string(),
            ));
        }
        let first = &found[0].1;
        let last = &found[n - 1].1;
        let middle_fits = (1..n - 1).all(|k| found[k].1 == search[k]);
        if !first.ends_with(&search[0]) || !last.starts_with(&search[n - 1]) || !middle_fits {
            return None;
        }
        Some((
            first[..first.len() - search[0].len()].to_string(),
            last[search[n - 1].len()..].to_string(),
        ))
    };
    let Some((start, (before, after))) = (0..texts.len()).find_map(|s| fits(s).map(|f| (s, f)))
    else {
        return Ok(None);
    };
    let mut lines = replace;
    if let Some(first) = lines.first_mut() {
        *first = format!("{before}{first}");
    }
    if let Some(last) = lines.last_mut() {
        last.push_str(&after);
    } else if !format!("{before}{after}").trim().is_empty() {
        lines.push(normalized(&format!("{before}{after}")));
    }
    let matched: Vec<&Paragraph> = texts[start..start + n]
        .iter()
        .map(|(i, _)| &paragraphs[*i])
        .collect();
    let mut changes = Vec::new();
    for (k, paragraph) in matched.iter().enumerate() {
        match lines.get(k) {
            Some(line) if *line == texts[start + k].1 => {}
            Some(line) => changes.push((paragraph.range.clone(), rewritten(paragraph, line))),
            // A text box keeps at least one paragraph
            None if k == 0 => changes.push((paragraph.range.clone(), rewritten(paragraph, ""))),
            None => changes.push((paragraph.range.clone(), String::new())),
        }
    }
    if lines.len() > n {
        let last = matched[n - 1];
        let added: String = lines[n..].iter().map(|l| rewritten(last, l)).collect();
        changes.push((last.range.end..last.range.end, added));
    }
    Ok(Some(splice(xml, changes)))
}

/// The replacements on a slide, or in its notes when the text is there; what wasn't found anywhere
fn edit_text(
    package: &mut Package,
    part: &str,
    replacements: &[Replacement],
) -> Result<Vec<String>, SlideEditError> {
    let mut slide = package.required(part)?;
    let notes_part = target_of(&relationships_of(&mut package.zip, part), "/notesSlide");
    let mut notes = match &notes_part {
        Some(notes) => package.part(notes)?,
        None => None,
    };
    let (mut slide_changed, mut notes_changed) = (false, false);
    let mut missing = Vec::new();
    for replacement in replacements {
        if let Some(new) = replaced(&slide, replacement)? {
            slide = new;
            slide_changed = true;
            continue;
        }
        if let Some(xml) = notes.as_mut() {
            if let Some(new) = replaced(xml, replacement)? {
                *xml = new;
                notes_changed = true;
                continue;
            }
        }
        let text = replacement.search.lines().find(|l| !l.trim().is_empty());
        missing.push(text.unwrap_or_default().trim().to_string());
    }
    if slide_changed {
        package.write(part, slide);
    }
    if let (true, Some(part), Some(xml)) = (notes_changed, notes_part, notes) {
        package.write(&part, xml);
    }
    Ok(missing)
}

/// Where a relationships file's targets are relative to: "ppt/slides/_rels/slide1.xml.rels" → "ppt/slides"
fn rels_folder(name: &str) -> Option<&str> {
    if name.starts_with("_rels/") {
        return Some("");
    }
    name.rsplit_once("/_rels/").map(|(folder, _)| folder)
}

/// Whether another part still points to it, as a slide with a link to the one being deleted
fn referenced_elsewhere(package: &mut Package, part: &str, except: &[String]) -> bool {
    let rels: Vec<String> = package
        .zip
        .file_names()
        .flatten()
        .map(|name| name.into_owned())
        .filter(|name| name.ends_with(".rels") && !except.contains(name))
        .collect();
    rels.iter().any(|name| {
        let Some(folder) = rels_folder(name) else {
            return false;
        };
        read_part(&mut package.zip, name, MAX_PART_BYTES)
            .ok()
            .flatten()
            .and_then(|xml| relationships(&xml, folder).ok())
            .is_some_and(|found| found.values().any(|(_, target)| target == part))
    })
}

fn rels_of(part: &str) -> String {
    let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
    format!("{dir}/_rels/{name}.rels")
}

/// A deleted slide's part, its relationships and its notes go too, unless another slide links to it
fn remove_slide(package: &mut Package, part: &str) {
    let notes = target_of(&relationships_of(&mut package.zip, part), "/notesSlide");
    let mut own = vec![PRESENTATION_RELS.to_string(), rels_of(part)];
    if let Some(notes) = &notes {
        own.push(rels_of(notes));
    }
    if referenced_elsewhere(package, part, &own) {
        return;
    }
    package.removed.insert(part.to_string());
    package.removed.insert(rels_of(part));
    if let Some(notes) = notes {
        package.removed.insert(rels_of(&notes));
        package.removed.insert(notes);
    }
}

/// The prefix the presentation gives the relationships namespace ("r")
fn relationships_prefix(presentation: &str) -> Option<String> {
    let mut reader = Reader::from_str(presentation);
    loop {
        match reader.read_event().ok()? {
            Event::Start(e) | Event::Empty(e) => {
                return e.attributes().with_checks(false).flatten().find_map(|a| {
                    let key: &str = a.key.as_ref();
                    let value = a
                        .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                        .ok()?;
                    let prefix = key.strip_prefix("xmlns:")?;
                    (value == RELATIONSHIPS_NS).then(|| prefix.to_string())
                });
            }
            Event::Eof => return None,
            _ => {}
        }
    }
}

enum Item {
    Old(usize),
    New(NewPart),
}

/// The sections PowerPoint groups slides in list them by id, so they follow the new order: a slide keeps its
/// section, and one added or moved goes into the section of the slide before it
fn section_changes(
    presentation: &str,
    order: &[Item],
    slides: &[Listed],
    moved: &HashSet<usize>,
) -> Result<Vec<(Range<usize>, String)>, SlideEditError> {
    let sections = elements(presentation, "section")?;
    if sections.is_empty() {
        return Ok(Vec::new());
    }
    let mut section_of = HashMap::new();
    let mut lists = Vec::new();
    for (index, section) in sections.iter().enumerate() {
        let inner = &presentation[section.range.clone()];
        let list = elements(inner, "sldIdLst")?.into_iter().next();
        if let Some(list) = &list {
            for item in elements(&inner[list.range.clone()], "sldId")? {
                let raw =
                    &inner[list.range.start + item.range.start..list.range.start + item.range.end];
                if let Some(id) = start_of(raw).and_then(|e| attribute(&e, "id")) {
                    section_of.insert(id, index);
                }
            }
        }
        lists.push(list.map(|l| {
            (
                section.range.start + l.range.start..section.range.start + l.range.end,
                l.name,
            )
        }));
    }
    let mut ids: Vec<Vec<u32>> = vec![Vec::new(); sections.len()];
    let mut current = 0;
    for item in order {
        let (id, own) = match item {
            Item::Old(i) if !moved.contains(i) => (
                slides[*i].id,
                section_of.get(&slides[*i].id.to_string()).copied(),
            ),
            Item::Old(i) => (slides[*i].id, None),
            Item::New(new) => (new.id, None),
        };
        if let Some(section) = own {
            current = section;
        }
        ids[current].push(id);
    }
    Ok(lists
        .into_iter()
        .zip(ids)
        .filter_map(|(list, ids)| {
            let (range, name) = list?;
            let items: String = ids
                .iter()
                .map(|id| format!(r#"<{}sldId id="{id}"/>"#, prefix(&name)))
                .collect();
            Some((range, format!("<{name}>{items}</{name}>")))
        })
        .collect())
}

/// Elements whose relationship is one of those ids, taken out
fn without_references(
    xml: &str,
    local: &str,
    ids: &HashSet<String>,
    offset: usize,
) -> Result<Vec<(Range<usize>, String)>, SlideEditError> {
    Ok(elements(xml, local)?
        .into_iter()
        .filter(|e| {
            start_of(&xml[e.range.clone()])
                .and_then(|s| relationship_id(&s).or_else(|| attribute(&s, "Id")))
                .is_some_and(|id| ids.contains(&id))
        })
        .map(|e| (offset + e.range.start..offset + e.range.end, String::new()))
        .collect())
}

fn new_version(
    bytes: &[u8],
    edits: &[SlideEdit],
) -> Result<(Vec<u8>, Vec<Missing>), SlideEditError> {
    let zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| Damaged)?;
    let mut package = Package {
        zip,
        written: HashMap::new(),
        removed: HashSet::new(),
    };
    let presentation = package.required(PRESENTATION)?;
    let rels = package.required(PRESENTATION_RELS)?;
    let targets = relationships(&rels, "ppt").map_err(|_| Damaged)?;
    let (list, slides) = listed_slides(&presentation, &targets)?;
    let count = slides.len();
    let index = |n: usize| {
        if (1..=count).contains(&n) {
            Ok(n - 1)
        } else {
            Err(NoSlide { slide: n })
        }
    };
    let place = |order: &[Item], i: usize| {
        order
            .iter()
            .position(|item| matches!(item, Item::Old(o) if *o == i))
    };

    let mut order: Vec<Item> = (0..count).map(Item::Old).collect();
    let mut moved = HashSet::new();
    let mut deleted = HashSet::new();
    let mut missing = Vec::new();
    let mut changed = false;
    let mut ids = FreshIds::new(&package.zip, &slides, &targets);
    let mut layouts: Option<Vec<Layout>> = None;
    let size = slide_size(&presentation).unwrap_or(WIDE);

    for edit in edits {
        match edit {
            SlideEdit::Delete { slides: numbers } => {
                for n in numbers {
                    let i = index(*n)?;
                    if let Some(at) = place(&order, i) {
                        order.remove(at);
                        deleted.insert(i);
                        changed = true;
                    }
                }
            }
            SlideEdit::Move { slide, to } => {
                let i = index(*slide)?;
                let at = place(&order, i).ok_or(NoSlide { slide: *slide })?;
                let item = order.remove(at);
                order.insert(to.saturating_sub(1).min(order.len()), item);
                moved.insert(i);
                changed = true;
            }
            SlideEdit::Edit {
                slide,
                replacements,
            } => {
                let i = index(*slide)?;
                if deleted.contains(&i) {
                    continue;
                }
                let not_found = edit_text(&mut package, &slides[i].part, replacements)?;
                changed |= not_found.len() < replacements.len();
                missing.extend(not_found.into_iter().map(|text| Missing {
                    slide: *slide,
                    text,
                }));
            }
            SlideEdit::Add {
                after,
                like,
                slides: new,
            } => {
                let at = match after {
                    None => order.len(),
                    Some(0) => 0,
                    Some(n) => place(&order, index(*n)?).ok_or(NoSlide { slide: *n })? + 1,
                };
                let like = match like {
                    Some(n) => {
                        let part = &slides[index(*n)?].part;
                        target_of(&relationships_of(&mut package.zip, part), "/slideLayout")
                    }
                    None => None,
                };
                let layouts = layouts.get_or_insert_with(|| layouts_of(&mut package, &targets));
                let like = like.and_then(|part| layouts.iter().position(|l| l.part == part));
                for (k, slide) in new.iter().enumerate() {
                    let layout = like
                        .or_else(|| pick_layout(layouts, slide))
                        .map(|i| &layouts[i]);
                    let part = add_slide(&mut package, layout, slide, size, &mut ids);
                    order.insert(at + k, Item::New(part));
                    changed = true;
                }
            }
        }
    }
    if !changed {
        return Err(match missing.into_iter().next() {
            Some(Missing { slide, text }) => SlideEditError::TextMissing { slide, text },
            None => Damaged,
        });
    }

    let deleted_rels: HashSet<String> = deleted.iter().map(|i| slides[*i].rel.clone()).collect();
    for i in &deleted {
        remove_slide(&mut package, &slides[*i].part);
    }
    let new_parts: Vec<&NewPart> = order
        .iter()
        .filter_map(|item| match item {
            Item::New(new) => Some(new),
            Item::Old(_) => None,
        })
        .collect();

    // The presentation's list of slides in the new order, its sections and its custom shows
    let r = relationships_prefix(&presentation).ok_or(Damaged)?;
    let mut changes = section_changes(&presentation, &order, &slides, &moved)?;
    let list_name = match &list {
        Some(list) => list.name.clone(),
        None => {
            let size_element = elements(&presentation, "sldSz")?;
            format!(
                "{}sldIdLst",
                prefix(&size_element.first().ok_or(Damaged)?.name)
            )
        }
    };
    let p = prefix(&list_name);
    let items: String = order
        .iter()
        .map(|item| match item {
            Item::Old(i) => slides[*i].raw.clone(),
            Item::New(new) => format!(r#"<{p}sldId id="{}" {r}:id="{}"/>"#, new.id, new.rel),
        })
        .collect();
    let rebuilt = format!("<{list_name}>{items}</{list_name}>");
    match &list {
        Some(list) => changes.push((list.range.clone(), rebuilt)),
        None => {
            let at = elements(&presentation, "sldSz")?
                .first()
                .ok_or(Damaged)?
                .range
                .start;
            changes.push((at..at, rebuilt));
        }
    }
    if !deleted_rels.is_empty() {
        for shows in elements(&presentation, "custShowLst")? {
            let inner = &presentation[shows.range.clone()];
            changes.extend(without_references(
                inner,
                "sld",
                &deleted_rels,
                shows.range.start,
            )?);
        }
    }
    package.write(PRESENTATION, splice(&presentation, changes));

    let mut rel_changes = without_references(&rels, "Relationship", &deleted_rels, 0)?;
    let end = rels.rfind("</Relationships>").ok_or(Damaged)?;
    let added: String = new_parts
        .iter()
        .map(|new| {
            format!(
                r#"<Relationship Id="{}" Type="{RELATIONSHIPS_NS}/slide" Target="{}"/>"#,
                new.rel,
                new.part.trim_start_matches("ppt/")
            )
        })
        .collect();
    rel_changes.push((end..end, added));
    package.write(PRESENTATION_RELS, splice(&rels, rel_changes));

    if let Some(types) = package.part(CONTENT_TYPES)? {
        let removed = package.removed.clone();
        let mut type_changes: Vec<(Range<usize>, String)> = elements(&types, "Override")?
            .into_iter()
            .filter(|e| {
                start_of(&types[e.range.clone()])
                    .and_then(|s| attribute(&s, "PartName"))
                    .is_some_and(|name| removed.contains(name.trim_start_matches('/')))
            })
            .map(|e| (e.range, String::new()))
            .collect();
        let end = types.rfind("</Types>").ok_or(Damaged)?;
        let added: String = new_parts
            .iter()
            .map(|new| {
                format!(
                    r#"<Override PartName="/{}" ContentType="{SLIDE_TYPE}"/>"#,
                    new.part
                )
            })
            .collect();
        type_changes.push((end..end, added));
        package.write(CONTENT_TYPES, splice(&types, type_changes));
    }

    Ok((written_zip(package)?, missing))
}

/// The zip again: changed parts written, removed ones left out, the rest copied without unpacking
fn written_zip(mut package: Package) -> Result<Vec<u8>, SlideEditError> {
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for i in 0..package.zip.len() {
        let file = package.zip.by_index_raw(i).map_err(|_| Damaged)?;
        let name = file.name().map_err(|_| Damaged)?.into_owned();
        if package.removed.contains(&name) {
            continue;
        }
        match package.written.remove(&name) {
            Some(xml) => {
                drop(file);
                out.start_file(name, options).map_err(|_| Damaged)?;
                out.write_all(xml.as_bytes()).map_err(|_| Damaged)?;
            }
            None => out.raw_copy_file(file).map_err(|_| Damaged)?,
        }
    }
    let mut added: Vec<(String, String)> = package.written.into_iter().collect();
    added.sort();
    for (name, xml) in added {
        out.start_file(name, options).map_err(|_| Damaged)?;
        out.write_all(xml.as_bytes()).map_err(|_| Damaged)?;
    }
    Ok(out.finish().map_err(|_| Damaged)?.into_inner())
}

/// The attached file never changes: the edits make a new version of it, kept in the conversation
#[tauri::command]
pub async fn edit_attached_presentation(
    presentation: String,
    edits: Vec<SlideEdit>,
) -> Result<PresentationVersion, SlideEditError> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(presentation)
            .map_err(|_| Damaged)?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err(Damaged);
        }
        let (written, missing) = new_version(&bytes, &edits)?;
        let text = presentation_text(&written, MAX_ATTACHED_TEXT).map_err(|_| Damaged)?;
        Ok(PresentationVersion {
            presentation: base64::engine::general_purpose::STANDARD.encode(written),
            text,
            missing,
        })
    })
    .await
    .map_err(|_| Damaged)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::presentation::tests::sample_pptx;
    use std::io::Read;

    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    /// The sample with some parts replaced or added
    fn with_parts(parts: &[(&str, String)]) -> Vec<u8> {
        let base = sample_pptx();
        let mut zip = ZipArchive::new(Cursor::new(base.as_slice())).unwrap();
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..zip.len() {
            let mut file = zip.by_index(i).unwrap();
            let name = file.name().unwrap().into_owned();
            if parts.iter().any(|(n, _)| *n == name) {
                continue;
            }
            let mut content = Vec::new();
            file.read_to_end(&mut content).unwrap();
            out.start_file(name, SimpleFileOptions::default()).unwrap();
            out.write_all(&content).unwrap();
        }
        for (name, content) in parts {
            out.start_file(*name, SimpleFileOptions::default()).unwrap();
            out.write_all(content.as_bytes()).unwrap();
        }
        out.finish().unwrap().into_inner()
    }

    fn layout(name: &str, kind: &str, placeholders: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="{kind}"><p:cSld name="{name}"><p:spTree>{placeholders}</p:spTree></p:cSld></p:sldLayout>"#
        )
    }

    fn deck() -> Vec<u8> {
        with_parts(&[
            (
                "[Content_Types].xml",
                r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>"#.to_string(),
            ),
            (
                "ppt/slideMasters/_rels/slideMaster1.xml.rels",
                format!(r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/theme" Target="../theme/theme1.xml"/><Relationship Id="rId3" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId4" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/></Relationships>"#),
            ),
            (
                "ppt/slideLayouts/slideLayout1.xml",
                layout("Title and Content", "obj", r#"<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr></p:sp>"#),
            ),
            (
                "ppt/slideLayouts/slideLayout2.xml",
                layout("Portada", "title", r#"<p:sp><p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr></p:sp>"#),
            ),
        ])
    }

    fn part(bytes: &[u8], name: &str) -> Option<String> {
        let mut zip = ZipArchive::new(Cursor::new(bytes)).unwrap();
        read_part(&mut zip, name, MAX_PART_BYTES).unwrap()
    }

    fn cover(title: &str, subtitle: &str) -> NewSlide {
        NewSlide {
            kind: SlideKind::Cover,
            title: title.into(),
            subtitle: subtitle.into(),
            paragraphs: Vec::new(),
        }
    }

    fn edit(slide: usize, search: &str, replace: &str) -> SlideEdit {
        SlideEdit::Edit {
            slide,
            replacements: vec![Replacement {
                search: search.into(),
                replace: replace.into(),
            }],
        }
    }

    #[test]
    fn adds_a_slide_at_the_end_with_the_templates_cover_layout() {
        let add = SlideEdit::Add {
            after: None,
            like: None,
            slides: vec![cover("Gracias", "Equipo de ventas")],
        };
        let (bytes, missing) = new_version(&deck(), &[add]).unwrap();
        assert!(missing.is_empty());
        let text = presentation_text(&bytes, 10_000).unwrap();
        assert!(text.contains("Slide 3 of 3: \"Gracias\" (layout \"Portada\")\nEquipo de ventas"));
        let slide = part(&bytes, "ppt/slides/slide3.xml").unwrap();
        assert!(slide.contains(r#"<p:ph type="ctrTitle"/>"#));
        assert!(slide.contains(r#"<p:ph type="subTitle" idx="1"/>"#));
        let rels = part(&bytes, "ppt/slides/_rels/slide3.xml.rels").unwrap();
        assert!(rels.contains(r#"Target="../slideLayouts/slideLayout2.xml""#));
        let types = part(&bytes, CONTENT_TYPES).unwrap();
        assert!(types.contains(r#"<Override PartName="/ppt/slides/slide3.xml""#));
        let presentation = part(&bytes, PRESENTATION).unwrap();
        assert!(presentation.contains(r#"<p:sldId id="258" r:id="rId4"/></p:sldIdLst>"#));
    }

    #[test]
    fn adds_content_slides_where_asked_with_bullets_in_the_body() {
        let slide = NewSlide {
            kind: SlideKind::Content,
            title: "Próximos pasos".into(),
            subtitle: String::new(),
            paragraphs: vec![NewParagraph {
                runs: vec![
                    TextRun {
                        text: "Abrir ".into(),
                        bold: false,
                    },
                    TextRun {
                        text: "Lima & Quito".into(),
                        bold: true,
                    },
                ],
                level: 1,
                bullet: Mark::Bullet,
            }],
        };
        let add = SlideEdit::Add {
            after: Some(1),
            like: None,
            slides: vec![slide],
        };
        let (bytes, _) = new_version(&deck(), &[add]).unwrap();
        let text = presentation_text(&bytes, 10_000).unwrap();
        assert!(text.contains(
            "Slide 2 of 3: \"Próximos pasos\" (layout \"Title and Content\")\nAbrir Lima & Quito"
        ));
        let xml = part(&bytes, "ppt/slides/slide3.xml").unwrap();
        assert!(xml.contains(r#"<p:ph idx="1"/>"#));
        assert!(xml.contains(r#"<a:pPr lvl="1"/><a:r><a:t>Abrir </a:t></a:r><a:r><a:rPr b="1"/><a:t>Lima &amp; Quito</a:t></a:r>"#));
    }

    #[test]
    fn copies_the_layout_of_the_slide_named_in_like() {
        let add = SlideEdit::Add {
            after: None,
            like: Some(2),
            slides: vec![cover("Cierre", "")],
        };
        let (bytes, _) = new_version(&deck(), &[add]).unwrap();
        let rels = part(&bytes, "ppt/slides/_rels/slide3.xml.rels").unwrap();
        assert!(rels.contains("slideLayout1.xml"));
        assert!(part(&bytes, "ppt/slides/slide3.xml")
            .unwrap()
            .contains(r#"<p:ph type="title"/>"#));
    }

    #[test]
    fn changes_text_inside_a_run_and_keeps_its_format() {
        // Slide 2 of the show is slide1.xml
        let (bytes, missing) = new_version(&deck(), &[edit(2, "12 %", "15 %")]).unwrap();
        assert!(missing.is_empty());
        let xml = part(&bytes, "ppt/slides/slide1.xml").unwrap();
        assert!(xml.contains(
            r#"<a:highlight><a:srgbClr val="FFFF00"/></a:highlight></a:rPr><a:t>15 %</a:t>"#
        ));
        assert!(presentation_text(&bytes, 10_000)
            .unwrap()
            .contains("Crecimos un 15 %"));
    }

    #[test]
    fn rewrites_paragraphs_across_runs_and_lines_with_their_first_runs_format() {
        let edits = [
            edit(2, "Crecimos un 12 %", "Crecimos un 20 %"),
            edit(2, "Línea partida", "Primera\nSegunda"),
            edit(2, "Recordar el trimestre", "Recordar el año"),
        ];
        let (bytes, missing) = new_version(&deck(), &edits).unwrap();
        assert!(missing.is_empty());
        let text = presentation_text(&bytes, 10_000).unwrap();
        assert!(text.contains("Crecimos un 20 %\nPrimera\nSegunda\n| Mes"));
        assert!(text.ends_with("Speaker notes:\nRecordar el año"));
        let xml = part(&bytes, "ppt/slides/slide1.xml").unwrap();
        assert!(xml.contains(r#"<a:p><a:r><a:rPr lang="es-CL"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr><a:t>Crecimos un 20 %</a:t></a:r></a:p>"#));
    }

    #[test]
    fn deletes_and_moves_slides_taking_their_parts_out() {
        let add = SlideEdit::Add {
            after: Some(2),
            like: None,
            slides: vec![cover("Gracias", "")],
        };
        let edits = [
            add,
            SlideEdit::Delete { slides: vec![2] },
            SlideEdit::Move { slide: 1, to: 2 },
        ];
        let (bytes, _) = new_version(&deck(), &edits).unwrap();
        let text = presentation_text(&bytes, 10_000).unwrap();
        assert!(text.contains("Slide 1 of 2: \"Gracias\""));
        assert!(text.contains("Slide 2 of 2, hidden"));
        assert!(part(&bytes, "ppt/slides/slide1.xml").is_none());
        assert!(part(&bytes, "ppt/notesSlides/notesSlide1.xml").is_none());
        assert!(!part(&bytes, PRESENTATION_RELS)
            .unwrap()
            .contains(r#"Id="rId2""#));
        assert!(!part(&bytes, CONTENT_TYPES).unwrap().contains("slide1.xml"));
    }

    #[test]
    fn keeps_sections_in_the_new_order() {
        let presentation = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="{REL}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:extLst><p:ext uri="{{521415D9}}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Uno" id="{{A}}"><p14:sldIdLst><p14:sldId id="257"/></p14:sldIdLst></p14:section><p14:section name="Dos" id="{{B}}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst></p:presentation>"#
        );
        let bytes = with_parts(&[("ppt/presentation.xml", presentation)]);
        let add = SlideEdit::Add {
            after: Some(1),
            like: None,
            slides: vec![cover("Nueva", "")],
        };
        let (bytes, _) = new_version(&bytes, &[add]).unwrap();
        let xml = part(&bytes, PRESENTATION).unwrap();
        assert!(xml.contains(r#"<p14:sldIdLst><p14:sldId id="257"/><p14:sldId id="258"/></p14:sldIdLst></p14:section><p14:section name="Dos" id="{B}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst>"#));
    }

    #[test]
    fn says_what_it_couldnt_do() {
        assert_eq!(
            new_version(&deck(), &[SlideEdit::Delete { slides: vec![7] }]).unwrap_err(),
            NoSlide { slide: 7 }
        );
        assert_eq!(
            new_version(&deck(), &[edit(1, "No está", "Algo")]).unwrap_err(),
            SlideEditError::TextMissing {
                slide: 1,
                text: "No está".into()
            }
        );
        let (_, missing) = new_version(
            &deck(),
            &[edit(1, "No está", "Algo"), edit(2, "12 %", "13 %")],
        )
        .unwrap();
        assert_eq!(
            missing,
            vec![Missing {
                slide: 1,
                text: "No está".into()
            }]
        );
        assert_eq!(new_version(b"not a zip", &[]).unwrap_err(), Damaged);
    }
}
