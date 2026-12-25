//! Browser entry points: a C ABI over the UCI text protocol, no binding generator needed.
use crate::uci::Uci;
use std::ptr::addr_of_mut;
use std::sync::Arc;

#[link(wasm_import_module = "env")]
extern "C" {
    fn host_output(ptr: *const u8, len: usize);
}
static mut ENGINE: Option<Uci> = None;

#[no_mangle]
pub extern "C" fn angel_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Runs one UCI line previously written to `angel_alloc(len)` memory; frees that memory.
/// # Safety
/// `ptr` must come from `angel_alloc(len)` with the same `len`, fully written.
#[no_mangle]
pub unsafe extern "C" fn angel_command(ptr: *mut u8, len: usize) {
    let bytes = Vec::from_raw_parts(ptr, len, len.max(1));
    let text = String::from_utf8_lossy(&bytes).into_owned();
    // WASM is single-threaded, so this exclusive reference cannot alias.
    let slot = &mut *addr_of_mut!(ENGINE);
    let e = slot.get_or_insert_with(|| Uci::new(Arc::new(|s: &str| host_output(s.as_ptr(), s.len()))));
    e.command(&text);
}
