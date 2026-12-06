//! Text in a picture, read with `Windows.Media.Ocr`.
//!
//! The engine is the one Windows ships and runs on this machine: no picture
//! leaves it. The helper reads the PNG the caller wrote, decodes it with the
//! system's own decoder and hands the pixels to the engine; it writes nothing.

use namzu_native_core::ocr::{
    MAX_PICTURE_BYTES, OcrLine, OcrReply, OcrRequest, OcrWord, round_out,
};
use namzu_native_core::protocol::{ErrorCode, WireError};
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapDecoder, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::{FileAccessMode, StorageFile};
use windows::core::HSTRING;

fn fail(message: impl Into<String>) -> WireError {
    WireError::new(ErrorCode::Internal, message)
}

fn win(what: &str, e: windows::core::Error) -> WireError {
    fail(format!("{what}: {e}"))
}

pub fn read(r: &OcrRequest) -> Result<OcrReply, WireError> {
    r.check()
        .map_err(|m| WireError::new(ErrorCode::BadRequest, m))?;
    let meta = std::fs::metadata(&r.path)
        .map_err(|_| WireError::new(ErrorCode::BadRequest, "`path` is not a file that exists"))?;
    if !meta.is_file() || meta.len() > MAX_PICTURE_BYTES {
        return Err(WireError::new(
            ErrorCode::BadRequest,
            "`path` is not a picture file of a size the helper reads",
        ));
    }

    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(r.path.as_str()))
        .and_then(|op| op.get())
        .map_err(|e| win("could not open the picture", e))?;
    let stream = file
        .OpenAsync(FileAccessMode::Read)
        .and_then(|op| op.get())
        .map_err(|e| win("could not read the picture", e))?;
    let decoder = BitmapDecoder::CreateAsync(&stream)
        .and_then(|op| op.get())
        .map_err(|e| win("could not decode the picture", e))?;
    let mut bitmap = decoder
        .GetSoftwareBitmapAsync()
        .and_then(|op| op.get())
        .map_err(|e| win("could not decode the picture", e))?;
    if bitmap
        .BitmapPixelFormat()
        .map_err(|e| win("picture format", e))?
        != BitmapPixelFormat::Bgra8
    {
        bitmap = SoftwareBitmap::Convert(&bitmap, BitmapPixelFormat::Bgra8)
            .map_err(|e| win("could not convert the picture", e))?;
    }
    let width = bitmap
        .PixelWidth()
        .map_err(|e| win("picture size", e))?
        .max(0) as u32;
    let height = bitmap
        .PixelHeight()
        .map_err(|e| win("picture size", e))?
        .max(0) as u32;
    let limit = OcrEngine::MaxImageDimension().map_err(|e| win("engine limit", e))?;
    if width > limit || height > limit {
        return Err(WireError::new(
            ErrorCode::BadRequest,
            format!(
                "the picture is {width}x{height}; the engine reads at most {limit} pixels on a side"
            ),
        ));
    }

    let engine = match &r.language {
        Some(tag) => {
            let language = Language::CreateLanguage(&HSTRING::from(tag.as_str()))
                .map_err(|_| WireError::new(ErrorCode::BadRequest, "not a language tag"))?;
            if !OcrEngine::IsLanguageSupported(&language).unwrap_or(false) {
                return Err(WireError::new(
                    ErrorCode::Unsupported,
                    format!("this Windows has no text-reading support for {tag}"),
                ));
            }
            OcrEngine::TryCreateFromLanguage(&language)
        }
        None => OcrEngine::TryCreateFromUserProfileLanguages(),
    }
    .map_err(|_| {
        WireError::new(
            ErrorCode::Unsupported,
            "this Windows has no text-reading language installed",
        )
    })?;
    let language = engine
        .RecognizerLanguage()
        .and_then(|l| l.LanguageTag())
        .map(|t| t.to_string())
        .unwrap_or_default();

    let result = engine
        .RecognizeAsync(&bitmap)
        .and_then(|op| op.get())
        .map_err(|e| win("the engine could not read the picture", e))?;
    let mut lines = Vec::new();
    for line in result.Lines().map_err(|e| win("lines", e))? {
        let text = line.Text().map_err(|e| win("line text", e))?.to_string();
        let mut words = Vec::new();
        for word in line.Words().map_err(|e| win("words", e))? {
            let b = word.BoundingRect().map_err(|e| win("word bounds", e))?;
            let (x, y, w, h) = round_out(
                f64::from(b.X),
                f64::from(b.Y),
                f64::from(b.Width),
                f64::from(b.Height),
            );
            words.push(OcrWord {
                text: word.Text().map_err(|e| win("word text", e))?.to_string(),
                x,
                y,
                width: w,
                height: h,
            });
        }
        if !text.trim().is_empty() && !words.is_empty() {
            lines.push(OcrLine { text, words });
        }
    }
    Ok(OcrReply {
        width,
        height,
        language,
        lines,
    })
}
