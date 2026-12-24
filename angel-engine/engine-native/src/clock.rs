//! Monotonic milliseconds and the stop signal, from the OS natively and from the host in WASM.
#[cfg(not(target_arch = "wasm32"))]
pub fn now_ms() -> f64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static T0: OnceLock<Instant> = OnceLock::new();
    T0.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}
#[cfg(target_arch = "wasm32")]
pub fn now_ms() -> f64 {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn host_now() -> f64;
    }
    unsafe { host_now() }
}
#[cfg(target_arch = "wasm32")]
pub fn host_stop() -> bool {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn host_should_stop() -> i32;
    }
    unsafe { host_should_stop() != 0 }
}
#[cfg(not(target_arch = "wasm32"))]
pub fn host_stop() -> bool {
    false
}
