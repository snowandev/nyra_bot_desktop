//! What Office's files (.xlsx, .pptx) share inside: a zip of XML parts, linked by relationship files

use std::collections::HashMap;
use std::io::{Cursor, Read, Seek, Write};

use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use zip::result::ZipResult;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// An attribute's value by its name as written ("r:id", "Target")
pub fn attribute(element: &BytesStart, name: &str) -> Option<String> {
    element
        .attributes()
        .with_checks(false)
        .flatten()
        .find(|a| a.key.as_ref() == name)
        .and_then(|a| {
            a.normalized_value(XmlVersion::Implicit1_0)
                .ok()
                .map(|v| v.into_owned())
        })
}

/// "r:id" → "id": the prefix a file gives a namespace may vary
pub fn local(name: &str) -> &str {
    name.split_once(':').map_or(name, |(_, local)| local)
}

/// "p:sldIdLst" → "p:", so what is written uses the prefix the file already gives its elements
pub fn prefix(name: &str) -> &str {
    name.rfind(':').map_or("", |at| &name[..=at])
}

/// An attribute in the relationships namespace ("r:id", "r:embed"), whatever prefix the file gives it, and never
/// an unprefixed one of the same name (a slide's or a sheet's own "id")
pub fn relationship_attribute(element: &BytesStart, name: &str) -> Option<String> {
    element
        .attributes()
        .with_checks(false)
        .flatten()
        .find(|a| {
            let key: &str = a.key.as_ref();
            key.contains(':') && local(key) == name
        })
        .and_then(|a| {
            a.normalized_value(XmlVersion::Implicit1_0)
                .ok()
                .map(|v| v.into_owned())
        })
}

/// Text for the XML: escaped, and without the control characters XML can't hold
pub fn xml_text(text: &str) -> String {
    let clean: String = text
        .chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .collect();
    quick_xml::escape::escape(clean.as_str()).into_owned()
}

/// Each relationship of a part, by its id: its type and the part it points to
pub type Relationships = HashMap<String, (String, String)>;

/// The relationships file of a part, beside it: "ppt/slides/slide1.xml" → "ppt/slides/_rels/slide1.xml.rels"
pub fn rels_path(part: &str) -> String {
    let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
    format!("{dir}/_rels/{name}.rels")
}

/// A relationship's target as a part name: relative to the folder of the part that names it, or from the root
pub fn resolve(dir: &str, target: &str) -> String {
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

/// The relationships in a .rels file, with their targets resolved from dir, the folder of the part they belong to
pub fn relationships(xml: &str, dir: &str) -> Result<Relationships, ()> {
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

/// The zip again: the parts in written replace theirs, those skip names are left out and the rest is copied without
/// unpacking; parts written that weren't in it are added at the end
pub fn rewrite_zip<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    mut written: HashMap<String, String>,
    skip: impl Fn(&str) -> bool,
) -> ZipResult<Vec<u8>> {
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for index in 0..zip.len() {
        let file = zip.by_index_raw(index)?;
        let name = file.name()?.into_owned();
        if skip(&name) {
            continue;
        }
        match written.remove(&name) {
            Some(xml) => {
                drop(file);
                out.start_file(name, options)?;
                out.write_all(xml.as_bytes())?;
            }
            None => out.raw_copy_file(file)?,
        }
    }
    let mut added: Vec<(String, String)> = written.into_iter().collect();
    added.sort();
    for (name, xml) in added {
        out.start_file(name, options)?;
        out.write_all(xml.as_bytes())?;
    }
    Ok(out.finish()?.into_inner())
}

/// The zip of an Office file, read part by part with a limit on what all of them unpack to together: a file can list
/// the same part thousands of times, and each one fits the limit of a part
pub struct Parts<R> {
    pub zip: ZipArchive<R>,
    left: u64,
}

impl<R: Read + Seek> Parts<R> {
    pub fn new(zip: ZipArchive<R>, max_total_bytes: u64) -> Self {
        Self {
            zip,
            left: max_total_bytes,
        }
    }

    /// Like read_part, and Err too once the parts read so far reach the total
    pub fn read(&mut self, name: &str, max_bytes: u64) -> Result<Option<String>, ()> {
        let text = read_part(&mut self.zip, name, max_bytes.min(self.left))?;
        self.left -= text.as_ref().map_or(0, |t| t.len() as u64);
        Ok(text)
    }
}

/// A part of the zip as text; None when it isn't there, Err when it is damaged or unpacks to more than max_bytes
/// (a small file can unpack to gigabytes)
pub fn read_part<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    name: &str,
    max_bytes: u64,
) -> Result<Option<String>, ()> {
    let Ok(file) = zip.by_name(name) else {
        return Ok(None);
    };
    let mut text = String::new();
    file.take(max_bytes + 1)
        .read_to_string(&mut text)
        .map_err(|_| ())?;
    if text.len() as u64 > max_bytes {
        return Err(());
    }
    Ok(Some(text))
}

/// The text an entity stands for, as quick-xml hands them apart from the text around them ("amp" → "&", "#233" → "é")
pub fn entity(name: &str) -> Option<String> {
    quick_xml::escape::unescape(&format!("&{name};"))
        .ok()
        .map(|s| s.into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_unpacking_once_the_parts_read_reach_the_total() {
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
        out.start_file("slide.xml", SimpleFileOptions::default())
            .unwrap();
        out.write_all(&[b'a'; 1000]).unwrap();
        let zip = ZipArchive::new(Cursor::new(out.finish().unwrap().into_inner())).unwrap();
        let mut parts = Parts::new(zip, 2500);
        assert!(parts.read("slide.xml", 2000).unwrap().is_some());
        assert!(parts.read("slide.xml", 2000).unwrap().is_some());
        assert!(parts.read("slide.xml", 2000).is_err());
        assert_eq!(parts.read("missing.xml", 2000), Ok(None));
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
        assert_eq!(
            resolve("xl", "worksheets/sheet1.xml"),
            "xl/worksheets/sheet1.xml"
        );
        assert_eq!(rels_path("xl/workbook.xml"), "xl/_rels/workbook.xml.rels");
    }

    #[test]
    fn finds_relationship_attributes_by_namespace_not_by_bare_name() {
        let mut reader = Reader::from_str(r#"<sheet name="A" sheetId="1" id="7" x:id="rId3"/>"#);
        let Ok(Event::Empty(element)) = reader.read_event() else {
            panic!("no element");
        };
        assert_eq!(
            relationship_attribute(&element, "id").as_deref(),
            Some("rId3")
        );
        assert_eq!(relationship_attribute(&element, "embed"), None);
    }

    #[test]
    fn rewrites_changed_parts_skips_some_and_adds_new_ones() {
        let mut out = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in [("a.xml", "<a/>"), ("b.xml", "<b/>"), ("c.xml", "<c/>")] {
            out.start_file(name, SimpleFileOptions::default()).unwrap();
            out.write_all(text.as_bytes()).unwrap();
        }
        let mut zip = ZipArchive::new(Cursor::new(out.finish().unwrap().into_inner())).unwrap();
        let written = HashMap::from([
            ("b.xml".to_string(), "<b2/>".to_string()),
            ("d.xml".to_string(), "<d/>".to_string()),
        ]);
        let bytes = rewrite_zip(&mut zip, written, |name| name == "c.xml").unwrap();
        let mut zip = ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), 3);
        assert_eq!(read_part(&mut zip, "a.xml", 100), Ok(Some("<a/>".into())));
        assert_eq!(read_part(&mut zip, "b.xml", 100), Ok(Some("<b2/>".into())));
        assert_eq!(read_part(&mut zip, "c.xml", 100), Ok(None));
        assert_eq!(read_part(&mut zip, "d.xml", 100), Ok(Some("<d/>".into())));
    }
}
