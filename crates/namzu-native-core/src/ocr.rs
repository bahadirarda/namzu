//! `ocr`: the text in a picture, read by the operating system's own engine.
//!
//! The caller writes a PNG (the one the model is about to see) and names it;
//! the helper reads it and answers with the words and where they are, in
//! pixels of that same picture, so no scaling or DPI mapping sits between the
//! text and a click. Nothing is sent anywhere: the engine is the one Windows
//! ships (`Windows.Media.Ocr`), and the helper writes no file for it.

use serde::{Deserialize, Serialize};

/// The largest picture the helper reads for `ocr`, in bytes.
pub const MAX_PICTURE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrRequest {
    /// An absolute path to a PNG the caller made.
    pub path: String,
    /// A BCP-47 tag (`en-US`). Absent: the languages of the user profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

impl OcrRequest {
    pub const DEFAULT_TIMEOUT_MS: u64 = 10_000;

    pub fn timeout_ms(&self) -> u64 {
        self.timeout_ms.unwrap_or(Self::DEFAULT_TIMEOUT_MS)
    }

    /// Why the request cannot be served, when it cannot: the path must be an
    /// absolute path to a `.png`, so the op cannot be used to read other files.
    pub fn check(&self) -> Result<(), String> {
        let path = std::path::Path::new(&self.path);
        if !path.is_absolute() {
            return Err("`path` must be an absolute path".into());
        }
        let is_png = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("png"));
        if !is_png {
            return Err("`path` must name a .png file".into());
        }
        Ok(())
    }
}

/// One word, in pixels of the picture, top-left origin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OcrWord {
    pub text: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// One line of text and its words, left to right.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OcrLine {
    pub text: String,
    pub words: Vec<OcrWord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OcrReply {
    /// The size of the picture that was read.
    pub width: u32,
    pub height: u32,
    /// The language the engine read it in.
    pub language: String,
    pub lines: Vec<OcrLine>,
}

/// A rectangle from the engine's floating-point bounds: rounded outward, so a
/// word is never reported smaller than it is, and never negative-sized.
pub fn round_out(x: f64, y: f64, width: f64, height: f64) -> (i32, i32, i32, i32) {
    let left = x.floor();
    let top = y.floor();
    let right = (x + width).ceil();
    let bottom = (y + height).ceil();
    (
        left as i32,
        top as i32,
        ((right - left).max(0.0)) as i32,
        ((bottom - top).max(0.0)) as i32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(path: &str) -> OcrRequest {
        OcrRequest {
            path: path.into(),
            language: None,
            timeout_ms: None,
        }
    }

    #[test]
    fn only_absolute_png_paths_are_read() {
        let absolute = if cfg!(windows) {
            "C:\\t\\a.png"
        } else {
            "/t/a.png"
        };
        assert!(request(absolute).check().is_ok());
        assert!(request("a.png").check().is_err());
        let text = if cfg!(windows) {
            "C:\\t\\a.txt"
        } else {
            "/t/a.txt"
        };
        assert!(request(text).check().is_err());
    }

    #[test]
    fn bounds_round_outward() {
        assert_eq!(round_out(10.4, 20.6, 5.2, 3.1), (10, 20, 6, 4));
        assert_eq!(round_out(0.0, 0.0, 0.0, 0.0), (0, 0, 0, 0));
    }
}
