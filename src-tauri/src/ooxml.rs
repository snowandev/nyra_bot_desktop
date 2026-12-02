//! What Office's files (.xlsx, .pptx) share inside: a zip of XML parts, linked by relationship files

use std::io::{Read, Seek};

use quick_xml::events::BytesStart;
use quick_xml::XmlVersion;
use zip::ZipArchive;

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
