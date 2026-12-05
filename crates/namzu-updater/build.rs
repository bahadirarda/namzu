//! Embeds the Windows manifest (never elevates, long paths, per-monitor DPI,
//! visual styles for the progress bar). The linker does it, so no resource
//! compiler is needed.

fn main() {
    println!("cargo:rerun-if-changed=namzu-updater.manifest");
    println!("cargo:rerun-if-changed=build.rs");
    let windows = std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|v| v == "windows");
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|v| v == "msvc");
    if windows && msvc {
        let dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
        println!("cargo:rustc-link-arg-bins=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-bins=/MANIFESTINPUT:{dir}/namzu-updater.manifest");
    }
}
