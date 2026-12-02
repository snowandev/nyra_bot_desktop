//! PowerPoint presentations turned into text the model can read: first their style (style.rs), then each slide in
//! the presentation's order, with its title, layout, the text of its boxes, its tables row by row and the speaker
//! notes. Pictures and drawings aren't text and are left out; so are slide numbers, dates and footers, which repeat
//! on every slide.

pub mod edit;
mod style;

use std::collections::HashMap;
use std::io::Cursor;

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use tauri::ipc::{InvokeBody, Request};
use zip::ZipArchive;

use crate::i18n::t;
use crate::ooxml::{attribute, entity, local, read_part};
use style::{look_of, read_theme, slide_heading, slide_size, style_block, Look};

/// .pptx and its kin with macros, as a show and as a template: the same parts inside
pub const PRESENTATION_EXTENSIONS: &[&str] = &["pptx", "pptm", "ppsx", "potx"];

/// The file itself: presentations carry their pictures, so they weigh more than a sheet; only their text is read
pub const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
/// What an attached presentation may take as text, as an attached text file: it goes with every message
pub const MAX_ATTACHED_TEXT: usize = 1024 * 1024;
/// In a connected folder the model reads it by lines, so more fits
pub const MAX_FOLDER_TEXT: usize = 4 * 1024 * 1024;
/// One slide's XML, unpacked; a real one never comes near this
const MAX_PART_BYTES: u64 = 32 * 1024 * 1024;

const PRESENTATION: &str = "ppt/presentation.xml";
const PRESENTATION_RELS: &str = "ppt/_rels/presentation.xml.rels";

pub fn is_presentation(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| PRESENTATION_EXTENSIONS.contains(&ext.to_lowercase().as_str()))
}

/// A relationship's target as a part name: relative to the folder of the part that names it, or from the root
fn resolve(dir: &str, target: &str) -> String {
    if let Some(absolute) = target.strip_prefix('/') {
        return absolute.to_string();
    }
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for piece in target.split('/') {
        match piece {
            ".." => {
                parts.pop();
            }
            "." | "" => {}
            piece => parts.push(piece),
        }
    }
    parts.join("/")
}

/// Each relationship of a part, by its id: its type and the part it points to
fn relationships(xml: &str, dir: &str) -> Result<HashMap<String, (String, String)>, ()> {
    let mut found = HashMap::new();
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event().map_err(|_| ())? {
            Event::Eof => break,
            Event::Empty(e) | Event::Start(e) if e.local_name().as_ref() == "Relationship" => {
                if let (Some(id), Some(target)) = (attribute(&e, "Id"), attribute(&e, "Target")) {
                    let kind = attribute(&e, "Type").unwrap_or_default();
                    found.insert(id, (kind, resolve(dir, &target)));
                }
            }
            _ => {}
        }
    }
    Ok(found)
}

/// The relationship id of a slide in the presentation's list: in the relationships namespace, whatever prefix the
/// file gives it, and not the slide's own numeric "id"
fn relationship_id(element: &BytesStart) -> Option<String> {
    element
        .attributes()
        .with_checks(false)
        .flatten()
        .find(|a| {
            let key: &str = a.key.as_ref();
            key.contains(':') && local(key) == "id"
        })
        .and_then(|a| {
            a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                .ok()
                .map(|v| v.into_owned())
        })
}

type Relationships = HashMap<String, (String, String)>;

/// The slides' parts in the order the presentation shows them, which needn't be their file names' order
fn slide_parts(presentation: &str, targets: &Relationships) -> Result<Vec<String>, ()> {
    let mut slides = Vec::new();
    let mut reader = Reader::from_str(presentation);
    loop {
        match reader.read_event().map_err(|_| ())? {
            Event::Eof => break,
            Event::Empty(e) | Event::Start(e) if e.local_name().as_ref() == "sldId" => {
                if let Some((_, part)) = relationship_id(&e).and_then(|id| targets.get(&id)) {
                    slides.push(part.clone());
                }
            }
            _ => {}
        }
    }
    Ok(slides)
}

#[derive(Default)]
struct Shape {
    // The placeholder it fills ("title", "body", "sldNum"…), None for a box of its own
    placeholder: Option<String>,
    paragraphs: Vec<String>,
}

#[derive(Default)]
struct SlideText {
    hidden: bool,
    title: Vec<String>,
    lines: Vec<String>,
}

/// The text of a slide or of its notes, by paragraph. keep: which placeholders' text counts (a box of its own is
/// None); a title's text goes apart.
fn text_of(xml: &str, keep: fn(Option<&str>) -> bool) -> Result<SlideText, ()> {
    let mut slide = SlideText::default();
    let mut reader = Reader::from_str(xml);
    let mut shape: Option<Shape> = None;
    let mut paragraph: Option<String> = None;
    let mut in_text = false;
    let mut row: Option<Vec<String>> = None;
    let mut cell: Option<String> = None;
    loop {
        let event = reader.read_event().map_err(|_| ())?;
        let started = matches!(event, Event::Start(_));
        match &event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.local_name().as_ref() {
                "sld" => slide.hidden = attribute(e, "show").as_deref() == Some("0"),
                "sp" if started => shape = Some(Shape::default()),
                "ph" => {
                    if let Some(shape) = shape.as_mut() {
                        // A placeholder without a type is one for content
                        shape.placeholder =
                            Some(attribute(e, "type").unwrap_or_else(|| "obj".into()));
                    }
                }
                "tr" if started => row = Some(Vec::new()),
                "tc" if started => cell = Some(String::new()),
                "p" if started => paragraph = Some(String::new()),
                "t" if started => in_text = true,
                "br" => {
                    if let Some(paragraph) = paragraph.as_mut() {
                        paragraph.push(' ');
                    }
                }
                _ => {}
            },
            Event::Text(text) if in_text => {
                if let Some(paragraph) = paragraph.as_mut() {
                    paragraph.push_str(&text.xml10_content());
                }
            }
            Event::GeneralRef(name) if in_text => {
                if let (Some(paragraph), Some(text)) = (paragraph.as_mut(), entity(name)) {
                    paragraph.push_str(&text);
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                "t" => in_text = false,
                "p" => {
                    let text = paragraph.take().unwrap_or_default();
                    let text = text.trim();
                    if text.is_empty() {
                        continue;
                    }
                    if let Some(cell) = cell.as_mut() {
                        if !cell.is_empty() {
                            cell.push(' ');
                        }
                        cell.push_str(text);
                    } else if let Some(shape) = shape.as_mut() {
                        shape.paragraphs.push(text.to_string());
                    } else {
                        slide.lines.push(text.to_string());
                    }
                }
                "tc" => {
                    if let (Some(row), Some(cell)) = (row.as_mut(), cell.take()) {
                        row.push(cell.replace('|', "\\|"));
                    }
                }
                "tr" => {
                    if let Some(row) = row.take().filter(|r| r.iter().any(|c| !c.is_empty())) {
                        slide.lines.push(format!("| {} |", row.join(" | ")));
                    }
                }
                "sp" => {
                    if let Some(shape) = shape.take() {
                        let placeholder = shape.placeholder.as_deref();
                        if matches!(placeholder, Some("title" | "ctrTitle")) {
                            slide.title.extend(shape.paragraphs);
                        } else if keep(placeholder) {
                            slide.lines.extend(shape.paragraphs);
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    Ok(slide)
}

/// On a slide, everything but the slide number, date, footer and header, which repeat on every slide
fn on_slide(placeholder: Option<&str>) -> bool {
    !matches!(placeholder, Some("sldNum" | "dt" | "ftr" | "hdr"))
}

/// In the notes, only what the speaker wrote: not the picture of the slide, nor its number
fn in_notes(placeholder: Option<&str>) -> bool {
    matches!(placeholder, Some("body"))
}

/// A part's relationships, from the .rels file beside it ("ppt/slides/_rels/slide1.xml.rels")
fn relationships_of(zip: &mut ZipArchive<Cursor<&[u8]>>, part: &str) -> Relationships {
    let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
    read_part(zip, &format!("{dir}/_rels/{name}.rels"), MAX_PART_BYTES)
        .ok()
        .flatten()
        .and_then(|rels| relationships(&rels, dir).ok())
        .unwrap_or_default()
}

/// The part a relationship of that kind points to ("…/notesSlide", "…/slideLayout", "…/theme")
fn target_of(rels: &Relationships, kind: &str) -> Option<String> {
    let mut found: Vec<&(String, String)> =
        rels.values().filter(|(k, _)| k.ends_with(kind)).collect();
    // The same one each time when there are several, as a map has no order
    found.sort_by(|a, b| a.1.cmp(&b.1));
    found.first().map(|(_, part)| part.clone())
}

/// A part's look (style.rs), with its relationships to name its pictures
fn look_at(zip: &mut ZipArchive<Cursor<&[u8]>>, part: &str) -> Option<Look> {
    let xml = read_part(zip, part, MAX_PART_BYTES).ok().flatten()?;
    Some(look_of(&xml, &relationships_of(zip, part)))
}

/// The presentation's style, then every slide in order, headed by its number, title and layout, with its text and
/// speaker notes. Past max_chars the rest is cut, saying so.
pub fn presentation_text(bytes: &[u8], max_chars: usize) -> Result<String, String> {
    let cant_open = || t("native.presentation.cantOpen");
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| cant_open())?;
    let presentation = read_part(&mut zip, PRESENTATION, MAX_PART_BYTES)
        .map_err(|_| cant_open())?
        .ok_or_else(cant_open)?;
    let rels = read_part(&mut zip, PRESENTATION_RELS, MAX_PART_BYTES)
        .map_err(|_| cant_open())?
        .ok_or_else(cant_open)?;
    let targets = relationships(&rels, "ppt").map_err(|_| cant_open())?;
    let slides = slide_parts(&presentation, &targets).map_err(|_| cant_open())?;

    // The template: the first master, and the theme it uses (else the presentation's)
    let master_part = target_of(&targets, "/slideMaster");
    let master = master_part
        .as_deref()
        .and_then(|part| look_at(&mut zip, part));
    let theme_part = master_part
        .as_deref()
        .and_then(|part| target_of(&relationships_of(&mut zip, part), "/theme"))
        .or_else(|| target_of(&targets, "/theme"));
    let theme = theme_part
        .and_then(|part| read_part(&mut zip, &part, MAX_PART_BYTES).ok().flatten())
        .map(|xml| read_theme(&xml))
        .unwrap_or_default();

    let mut layouts: HashMap<String, Look> = HashMap::new();
    let mut slide_looks = Vec::new();
    let mut blocks = Vec::new();
    for (index, part) in slides.iter().enumerate() {
        let Ok(Some(xml)) = read_part(&mut zip, part, MAX_PART_BYTES) else {
            continue;
        };
        let Ok(slide) = text_of(&xml, on_slide) else {
            continue;
        };
        let rels = relationships_of(&mut zip, part);
        let notes = target_of(&rels, "/notesSlide")
            .and_then(|notes| read_part(&mut zip, &notes, MAX_PART_BYTES).ok().flatten())
            .and_then(|xml| text_of(&xml, in_notes).ok())
            .map(|notes| notes.lines)
            .unwrap_or_default();
        let layout_part = target_of(&rels, "/slideLayout");
        if let Some(layout_part) = &layout_part {
            if !layouts.contains_key(layout_part) {
                if let Some(look) = look_at(&mut zip, layout_part) {
                    layouts.insert(layout_part.clone(), look);
                }
            }
        }
        let look = look_of(&xml, &rels);
        let heading = slide_heading(
            &look,
            layout_part.as_ref().and_then(|p| layouts.get(p)),
            &theme,
        );
        slide_looks.push(look);

        let hidden = if slide.hidden { ", hidden" } else { "" };
        let title = if slide.title.is_empty() {
            "(no title)".to_string()
        } else {
            format!("\"{}\"", slide.title.join(" "))
        };
        let mut block = format!(
            "Slide {} of {}{hidden}: {title}{heading}\n",
            index + 1,
            slides.len()
        );
        for line in &slide.lines {
            block.push_str(line);
            block.push('\n');
        }
        if !notes.is_empty() {
            block.push_str("Speaker notes:\n");
            for line in &notes {
                block.push_str(line);
                block.push('\n');
            }
        }
        blocks.push(block);
    }

    let mut used_layouts: Vec<&Look> = layouts.values().collect();
    used_layouts.sort_by(|a, b| a.name.cmp(&b.name));
    let slide_refs: Vec<&Look> = slide_looks.iter().collect();
    let mut out = style_block(
        &theme,
        slide_size(&presentation),
        master.as_ref(),
        &used_layouts,
        &slide_refs,
    );
    if !out.is_empty() {
        out.push('\n');
    }
    for (index, block) in blocks.iter().enumerate() {
        if out.len() + block.len() > max_chars {
            out.push_str(&format!(
                "[Cut here: slides {} to {} don't fit]\n",
                index + 1,
                blocks.len()
            ));
            break;
        }
        out.push_str(block);
        out.push('\n');
    }
    Ok(out.trim_end().to_string())
}

/// An attached presentation, as the raw request body so megabytes don't go through JSON
#[tauri::command]
pub async fn read_presentation(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(t("native.presentation.notReceived"));
    };
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(t("native.presentation.tooBig"));
    }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || presentation_text(&bytes, MAX_ATTACHED_TEXT))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const SLIDE_1: &str = r#"<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
        <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Ventas &amp; costes</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:rPr lang="es-CL"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:rPr><a:t>Crecimos un </a:t></a:r><a:r><a:rPr sz="2400" b="1"><a:solidFill><a:srgbClr val="e87722"/></a:solidFill><a:highlight><a:srgbClr val="FFFF00"/></a:highlight></a:rPr><a:t>12 %</a:t></a:r></a:p><a:p></a:p><a:p><a:r><a:t>Línea</a:t></a:r><a:br/><a:r><a:t>partida</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum" idx="12"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>
        <p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Mes</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Total | neto</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Enero</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>100</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;

    const SLIDE_2: &str = r#"<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" show="0"><p:cSld><p:bg><p:bgPr><a:blipFill/></p:bgPr></p:bg><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Caja suelta</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;

    const NOTES_1: &str = r#"<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Recordar el trimestre</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum" idx="5"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>"#;

    const THEME: &str = r#"<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Nyra"><a:themeElements><a:clrScheme name="Nyra"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="E87722"/></a:accent1><a:accent2><a:srgbClr val="2E75B6"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Nyra"><a:majorFont><a:latin typeface="Montserrat"/><a:ea typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Open Sans"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>"#;

    const MASTER: &str = r#"<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:pic><p:blipFill><a:blip r:embed="rId2"><a:extLst><a:ext uri="{28A0092B}"/></a:extLst></a:blip></p:blipFill><p:spPr><a:xfrm><a:off x="10800000" y="180000"/><a:ext cx="1080000" cy="360000"/></a:xfrm></p:spPr></p:pic></p:spTree></p:cSld><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4000" b="1"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr><a:lvl2pPr><a:defRPr sz="1600"/></a:lvl2pPr></p:bodyStyle></p:txStyles></p:sldMaster>"#;

    /// A presentation whose second slide file comes first in the show, and whose first has notes
    pub(crate) fn sample_pptx() -> Vec<u8> {
        use std::io::Write;
        use zip::write::SimpleFileOptions;
        let rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        let parts = [
            (
                "ppt/presentation.xml".to_string(),
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="{rel}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>"#
                ),
            ),
            (
                "ppt/_rels/presentation.xml.rels".to_string(),
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="{rel}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="{rel}/slide" Target="/ppt/slides/slide2.xml"/></Relationships>"#
                ),
            ),
            ("ppt/slides/slide1.xml".to_string(), SLIDE_1.to_string()),
            ("ppt/slides/slide2.xml".to_string(), SLIDE_2.to_string()),
            (
                "ppt/slides/_rels/slide1.xml.rels".to_string(),
                format!(
                    r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="{rel}/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>"#
                ),
            ),
            (
                "ppt/notesSlides/notesSlide1.xml".to_string(),
                NOTES_1.to_string(),
            ),
            ("ppt/theme/theme1.xml".to_string(), THEME.to_string()),
            ("ppt/slideMasters/slideMaster1.xml".to_string(), MASTER.to_string()),
            (
                "ppt/slideMasters/_rels/slideMaster1.xml.rels".to_string(),
                format!(r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/theme" Target="../theme/theme1.xml"/><Relationship Id="rId2" Type="{rel}/image" Target="../media/image1.png"/></Relationships>"#),
            ),
            (
                "ppt/slideLayouts/slideLayout1.xml".to_string(),
                r#"<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld name="Title and Content"><p:spTree/></p:cSld></p:sldLayout>"#.to_string(),
            ),
        ];
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in parts {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn reads_slides_in_the_shows_order_with_their_style_titles_tables_and_notes() {
        let text = presentation_text(&sample_pptx(), 10_000).unwrap();
        assert_eq!(
            text,
            "Style of the presentation\n\
             Slide size: 16:9, 33.9 × 19.1 cm\n\
             Theme colors: dark 1 #000000, light 1 #FFFFFF, dark 2 #1F2A44, light 2 #E7E6E6, accent 1 #E87722, \
             accent 2 #2E75B6, accent 3 #A5A5A5, accent 4 #FFC000, accent 5 #5B9BD5, accent 6 #70AD47, hyperlink #0563C1\n\
             Theme fonts: headings Montserrat, body Open Sans\n\
             Template titles: 40 pt, bold, dark 2 (#1F2A44), Montserrat\n\
             Template text: 18 pt, dark 1 (#000000), Open Sans\n\
             Template background: light 1 (#FFFFFF)\n\
             On every slide, from the template: picture \"image1.png\", top right, 3 × 1 cm\n\
             Colors the text uses: #E87722 ×1, accent 1 (#E87722) ×1\n\
             \n\
             Slide 1 of 2, hidden: (no title) (background a picture)\n\
             Caja suelta\n\
             \n\
             Slide 2 of 2: \"Ventas & costes\" (layout \"Title and Content\")\n\
             Crecimos un 12 %\n\
             Línea partida\n\
             | Mes | Total \\| neto |\n\
             | Enero | 100 |\n\
             Speaker notes:\n\
             Recordar el trimestre"
        );
    }

    #[test]
    fn cuts_what_doesnt_fit_and_says_so() {
        let whole = presentation_text(&sample_pptx(), 10_000).unwrap();
        let second = whole.find("Slide 2 of 2").unwrap();
        let text = presentation_text(&sample_pptx(), second).unwrap();
        assert!(text.contains("Slide 1 of 2, hidden"));
        assert!(text.ends_with("[Cut here: slides 2 to 2 don't fit]"));
    }

    #[test]
    fn refuses_what_isnt_a_presentation() {
        assert!(presentation_text(b"not a zip", 1000).is_err());
        assert!(is_presentation("Informe.PPTX"));
        assert!(!is_presentation("informe.ppt"));
    }

    #[test]
    fn resolves_relationship_targets() {
        assert_eq!(
            resolve("ppt/slides", "../notesSlides/notesSlide1.xml"),
            "ppt/notesSlides/notesSlide1.xml"
        );
        assert_eq!(
            resolve("ppt", "/ppt/slides/slide2.xml"),
            "ppt/slides/slide2.xml"
        );
    }
}
