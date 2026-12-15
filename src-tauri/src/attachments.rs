//! Attachment content (base64 images, PDF pages, text files) lives in its own table, one row per attachment,
//! so saving a conversation after every reply doesn't rewrite megabytes that never change. Inside the stored
//! conversation each attachment is reduced to `{ "id": … }` and filled back in when it is loaded.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::de::IgnoredAny;
use serde_json::{json, Value};

/// What a folder's home lists of each attachment, in columns of their own so listing them never reads the content.
/// A transcript belongs to its audio and a version Nyra made of a sheet to the sheet attached: both are "derived".
pub const LISTING_SCHEMA: &str = "
    ALTER TABLE attachments ADD COLUMN name TEXT;
    ALTER TABLE attachments ADD COLUMN kind TEXT;
    ALTER TABLE attachments ADD COLUMN mime_type TEXT;
    ALTER TABLE attachments ADD COLUMN page INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE attachments ADD COLUMN derived INTEGER NOT NULL DEFAULT 0;
";

struct Listing<'a> {
    name: Option<&'a str>,
    kind: Option<&'a str>,
    mime_type: Option<&'a str>,
    /// A web page read from a pasted link
    page: bool,
    derived: bool,
}

fn listing(attachment: &Value) -> Listing<'_> {
    let text = |field: &str| attachment.get(field).and_then(Value::as_str);
    Listing {
        name: text("name"),
        kind: text("kind"),
        mime_type: text("mimeType"),
        page: text("url").is_some(),
        derived: attachment.get("transcriptOf").is_some() || attachment.get("version").is_some(),
    }
}

fn store(
    connection: &Connection,
    conversation_id: &str,
    id: &str,
    attachment: &Value,
) -> rusqlite::Result<()> {
    let found = listing(attachment);
    connection.execute(
        "INSERT OR REPLACE INTO attachments (conversation_id, id, data, name, kind, mime_type, page, derived)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            conversation_id,
            id,
            attachment.to_string(),
            found.name,
            found.kind,
            found.mime_type,
            found.page,
            found.derived
        ],
    )?;
    Ok(())
}

/// Fills the listing columns of the attachments stored before they existed. A damaged row stays unlisted.
pub fn list_existing(connection: &Connection) -> rusqlite::Result<()> {
    let keys: Vec<(String, String)> = {
        let mut statement = connection.prepare("SELECT conversation_id, id FROM attachments")?;
        let rows = statement.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    // One row at a time: together they hold every file ever attached
    let mut read = connection
        .prepare("SELECT data FROM attachments WHERE conversation_id = ?1 AND id = ?2")?;
    let mut update = connection.prepare(
        "UPDATE attachments SET name = ?3, kind = ?4, mime_type = ?5, page = ?6, derived = ?7
         WHERE conversation_id = ?1 AND id = ?2",
    )?;
    for (conversation_id, id) in keys {
        let raw: String = read.query_row(params![conversation_id, id], |row| row.get(0))?;
        let Ok(attachment) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        let found = listing(&attachment);
        update.execute(params![
            conversation_id,
            id,
            found.name,
            found.kind,
            found.mime_type,
            found.page,
            found.derived
        ])?;
    }
    Ok(())
}

fn messages_mut(data: &mut Value) -> impl Iterator<Item = &mut Value> {
    data.get_mut("messages")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
}

fn attachments_mut(data: &mut Value) -> impl Iterator<Item = &mut Value> {
    // get_mut instead of indexing: indexing a missing key for writing would add it as null
    messages_mut(data)
        .filter_map(|message| message.get_mut("attachments").and_then(Value::as_array_mut))
        .flatten()
}

/// One stored attachment as it was attached, for opening it outside its conversation (a folder's home); None when
/// it isn't there or its row is damaged
pub fn stored(
    connection: &Connection,
    conversation_id: &str,
    id: &str,
) -> rusqlite::Result<Option<String>> {
    let found: Option<String> = connection
        .query_row(
            "SELECT data FROM attachments WHERE conversation_id = ?1 AND id = ?2",
            params![conversation_id, id],
            |row| row.get(0),
        )
        .optional()?;
    // Checked without building it: it can be megabytes the frontend parses anyway
    Ok(found.filter(|raw| {
        raw.trim_start().starts_with('{') && serde_json::from_str::<IgnoredAny>(raw).is_ok()
    }))
}

/// Stores the attachments that come with content and leaves `{ id }` in their place. One that is already
/// `{ id }` was stored by an earlier save. Returns the ids the conversation still uses.
pub fn move_out(
    connection: &Connection,
    conversation_id: &str,
    data: &mut Value,
) -> rusqlite::Result<HashSet<String>> {
    let mut used = HashSet::new();
    for attachment in attachments_mut(data) {
        let Some(id) = attachment["id"].as_str().map(str::to_string) else {
            continue;
        };
        let has_content = attachment
            .as_object()
            .is_some_and(|fields| fields.len() > 1);
        if has_content {
            store(connection, conversation_id, &id, attachment)?;
            *attachment = json!({ "id": id });
        }
        used.insert(id);
    }
    Ok(used)
}

/// Editing or regenerating can drop messages; their attachments would otherwise stay on disk forever.
pub fn delete_unused(
    connection: &Connection,
    conversation_id: &str,
    used: &HashSet<String>,
) -> rusqlite::Result<()> {
    let mut statement =
        connection.prepare("SELECT id FROM attachments WHERE conversation_id = ?1")?;
    let stored: Vec<String> = statement
        .query_map(params![conversation_id], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in stored.iter().filter(|id| !used.contains(*id)) {
        connection.execute(
            "DELETE FROM attachments WHERE conversation_id = ?1 AND id = ?2",
            params![conversation_id, id],
        )?;
    }
    Ok(())
}

/// Puts each attachment's content back. A reference to one that isn't stored is dropped, since the
/// interface can't show an attachment it knows nothing about.
pub fn fill_in(
    connection: &Connection,
    conversation_id: &str,
    data: &mut Value,
) -> rusqlite::Result<()> {
    let mut statement =
        connection.prepare("SELECT id, data FROM attachments WHERE conversation_id = ?1")?;
    let mut stored: HashMap<String, Value> = statement
        .query_map(params![conversation_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .filter_map(|row| row.ok())
        .filter_map(|(id, raw)| serde_json::from_str(&raw).ok().map(|value| (id, value)))
        .collect();

    // Each stored attachment is moved into its last reference and copied only into the ones before it
    let mut uses: HashMap<String, usize> = HashMap::new();
    for attachment in attachments_mut(data) {
        let id = attachment["id"].as_str().unwrap_or_default();
        *uses.entry(id.to_string()).or_default() += 1;
    }
    for message in messages_mut(data) {
        if let Some(attachments) = message.get_mut("attachments").and_then(Value::as_array_mut) {
            attachments.retain_mut(|attachment| {
                let id = attachment["id"].as_str().unwrap_or_default();
                let left = uses.get_mut(id).map_or(0, |left| {
                    *left -= 1;
                    *left
                });
                let full = if left == 0 {
                    stored.remove(id)
                } else {
                    stored.get(id).cloned()
                };
                match full {
                    Some(full) => {
                        *attachment = full;
                        true
                    }
                    // Already complete (stored before attachments had their own table) or missing for good
                    None => attachment
                        .as_object()
                        .is_some_and(|fields| fields.len() > 1),
                }
            });
        }
    }
    Ok(())
}

/// The PDFs of a conversation whose text was already read, by id: importing it again keeps what was read instead of
/// reading the same file once more
pub fn read_pdfs(
    connection: &Connection,
    conversation_id: &str,
) -> rusqlite::Result<HashMap<String, Value>> {
    let mut statement =
        connection.prepare("SELECT id, data FROM attachments WHERE conversation_id = ?1")?;
    let rows = statement.query_map(params![conversation_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    Ok(rows
        .filter_map(Result::ok)
        .filter_map(|(id, raw)| {
            serde_json::from_str::<Value>(&raw)
                .ok()
                .map(|value| (id, value))
        })
        .filter(|(_, value)| value["kind"] == "pdf" && value.get("pageCount").is_some())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_one_stored_attachment_and_never_a_damaged_row() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE attachments (conversation_id TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL);
               INSERT INTO attachments VALUES
                 ('c1', 'a1', '{"id":"a1","kind":"pdf","name":"Bioacústica.pdf"}'),
                 ('c1', 'a2', 'no es json'),
                 ('c2', 'a1', '{"id":"a1","kind":"text","name":"Otra.txt"}');"#,
        )
        .unwrap();
        let found = stored(&db, "c1", "a1").unwrap().unwrap();
        assert!(found.contains("Bioacústica.pdf"));
        assert_eq!(stored(&db, "c1", "a2").unwrap(), None);
        assert_eq!(stored(&db, "c1", "nope").unwrap(), None);
        db.execute_batch(
            r#"INSERT INTO attachments VALUES ('c1', 'a3', '["no", "es", "un objeto"]'),
                                              ('c1', 'a4', '{"cortado": "a medias');"#,
        )
        .unwrap();
        assert_eq!(stored(&db, "c1", "a3").unwrap(), None);
        assert_eq!(stored(&db, "c1", "a4").unwrap(), None);
    }

    fn with_table() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE attachments (conversation_id TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
                                       PRIMARY KEY (conversation_id, id));",
        )
        .unwrap();
        db.execute_batch(LISTING_SCHEMA).unwrap();
        db
    }

    #[test]
    fn an_attachment_used_twice_is_filled_in_both_places() {
        let db = with_table();
        let mut data = json!({ "messages": [
            { "role": "user", "attachments": [{ "id": "f", "name": "Ranas.pdf", "kind": "pdf", "data": "x" }] },
            { "role": "user", "attachments": [{ "id": "f" }, { "id": "gone" }] },
            { "role": "user", "attachments": [{ "id": "f" }] }
        ]});
        let full = data["messages"][0]["attachments"][0].clone();
        move_out(&db, "c", &mut data).unwrap();
        fill_in(&db, "c", &mut data).unwrap();
        assert_eq!(data["messages"][0]["attachments"][0], full);
        assert_eq!(data["messages"][1]["attachments"], json!([full]));
        assert_eq!(data["messages"][2]["attachments"][0], full);
    }

    #[test]
    fn keeps_what_a_folder_lists_of_each_attachment_in_columns() {
        let db = with_table();
        let mut data = json!({ "messages": [{ "role": "user", "attachments": [
            { "id": "p", "name": "Guía.html", "kind": "text", "mimeType": "text/html", "url": "https://example.com" },
            { "id": "t", "name": "Notas.txt", "kind": "text", "transcriptOf": "a" }
        ]}]});
        move_out(&db, "c", &mut data).unwrap();
        db.execute(
            "INSERT INTO attachments (conversation_id, id, data) VALUES ('c', 'old', ?1), ('c', 'bad', 'roto')",
            params![r#"{"name":"Viejo.xlsx","kind":"text","version":{"number":2}}"#],
        )
        .unwrap();
        list_existing(&db).unwrap();
        type Row = (String, Option<String>, Option<String>, bool, bool);
        let rows: Vec<Row> = db
            .prepare("SELECT id, name, mime_type, page, derived FROM attachments ORDER BY id")
            .unwrap()
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(
            rows,
            vec![
                ("bad".into(), None, None, false, false),
                ("old".into(), Some("Viejo.xlsx".into()), None, false, true),
                (
                    "p".into(),
                    Some("Guía.html".into()),
                    Some("text/html".into()),
                    true,
                    false
                ),
                ("t".into(), Some("Notas.txt".into()), None, false, true),
            ]
        );
    }
}
