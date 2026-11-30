//! Khay "Gom ảnh": giữ danh sách ảnh đã gom theo ĐÚNG thứ tự, mỗi ảnh là một
//! file PNG trong thư mục tạm. Phần này thuần std (không phụ thuộc Tauri) để
//! test độc lập; phần theo dõi clipboard / lệnh Tauri nằm ở `collector/mod.rs`.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

pub struct Tray {
    dir: PathBuf,
    items: Vec<PathBuf>,
    hashes: Vec<u64>,
}

fn hash_bytes(bytes: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

impl Tray {
    /// `dir`: thư mục tạm chứa ảnh của khay (tạo khi cần).
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, items: Vec::new(), hashes: Vec::new() }
    }

    pub fn items(&self) -> &[PathBuf] {
        &self.items
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    /// Thêm một ảnh (đã mã hoá PNG). Trả về `Ok(None)` nếu ảnh trùng với một ảnh
    /// đã có trong khay (Chrome/clipboard hay báo thay đổi 2 lần cho 1 lần copy,
    /// hoặc người dùng lỡ copy lại cùng ảnh); ngược lại `Ok(Some(số ảnh mới))`.
    /// `key` là dữ liệu dùng để so trùng (thường là pixel thô, không phụ thuộc
    /// cách mã hoá PNG).
    pub fn add(&mut self, png: &[u8], key: &[u8]) -> std::io::Result<Option<usize>> {
        let h = hash_bytes(key);
        if self.hashes.contains(&h) {
            return Ok(None);
        }
        std::fs::create_dir_all(&self.dir)?;
        let mut path = self.dir.join(format!("{:03}.png", self.items.len() + 1));
        let mut n = 1;
        while path.exists() {
            path = self.dir.join(format!("{:03}_{n}.png", self.items.len() + 1));
            n += 1;
        }
        std::fs::write(&path, png)?;
        self.items.push(path);
        self.hashes.push(h);
        Ok(Some(self.items.len()))
    }

    /// Xoá ảnh cuối cùng (lỡ gom nhầm). Trả về số ảnh còn lại.
    pub fn remove_last(&mut self) -> usize {
        if let Some(p) = self.items.pop() {
            let _ = std::fs::remove_file(p);
            self.hashes.pop();
        }
        self.items.len()
    }

    /// Xoá hết ảnh trong khay (cả file tạm).
    pub fn clear(&mut self) {
        for p in self.items.drain(..) {
            let _ = std::fs::remove_file(p);
        }
        self.hashes.clear();
    }

    /// Chép toàn bộ ảnh ra thư mục mới `dest_parent/<folder_name>` theo đúng thứ
    /// tự, tên `001.png`, `002.png`… Không ghi đè: nếu thư mục đã có thì thêm `_1`, `_2`.
    /// Trả về (thư mục đích, danh sách file đã ghi).
    pub fn save_all(&self, dest_parent: &Path, folder_name: &str) -> std::io::Result<(PathBuf, Vec<PathBuf>)> {
        let mut dest = dest_parent.join(folder_name);
        let mut n = 1;
        while dest.exists() {
            dest = dest_parent.join(format!("{folder_name}_{n}"));
            n += 1;
        }
        std::fs::create_dir_all(&dest)?;
        let mut written = Vec::with_capacity(self.items.len());
        for (i, src) in self.items.iter().enumerate() {
            let target = dest.join(format!("{:03}.png", i + 1));
            std::fs::copy(src, &target)?;
            written.push(target);
        }
        Ok((dest, written))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("snapdoc_tray_test_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn giu_dung_thu_tu_va_dem_so_anh() {
        let dir = tmp("order");
        let mut t = Tray::new(dir.join("tray"));
        assert_eq!(t.add(b"png-B", b"B").unwrap(), Some(1));
        assert_eq!(t.add(b"png-A", b"A").unwrap(), Some(2));
        assert_eq!(t.add(b"png-C", b"C").unwrap(), Some(3));
        let contents: Vec<Vec<u8>> = t.items().iter().map(|p| std::fs::read(p).unwrap()).collect();
        assert_eq!(contents, vec![b"png-B".to_vec(), b"png-A".to_vec(), b"png-C".to_vec()]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bo_qua_anh_trung() {
        let dir = tmp("dup");
        let mut t = Tray::new(dir.join("tray"));
        assert_eq!(t.add(b"x1", b"same").unwrap(), Some(1));
        assert_eq!(t.add(b"x2", b"same").unwrap(), None);
        assert_eq!(t.add(b"y", b"other").unwrap(), Some(2));
        assert_eq!(t.add(b"x3", b"same").unwrap(), None, "trùng với ảnh không phải ảnh cuối cũng bỏ qua");
        assert_eq!(t.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn luu_tat_ca_theo_thu_tu_khong_ghi_de() {
        let dir = tmp("save");
        let mut t = Tray::new(dir.join("tray"));
        t.add(b"first", b"1").unwrap();
        t.add(b"second", b"2").unwrap();
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let (d1, files) = t.save_all(&out, "Gom_anh").unwrap();
        assert_eq!(d1, out.join("Gom_anh"));
        assert_eq!(files.len(), 2);
        assert_eq!(std::fs::read(d1.join("001.png")).unwrap(), b"first");
        assert_eq!(std::fs::read(d1.join("002.png")).unwrap(), b"second");
        let (d2, _) = t.save_all(&out, "Gom_anh").unwrap();
        assert_eq!(d2, out.join("Gom_anh_1"), "không được ghi đè thư mục cũ");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn xoa_anh_cuoi_va_xoa_het() {
        let dir = tmp("clear");
        let mut t = Tray::new(dir.join("tray"));
        t.add(b"a", b"a").unwrap();
        t.add(b"b", b"b").unwrap();
        let last = t.items()[1].clone();
        assert_eq!(t.remove_last(), 1);
        assert!(!last.exists());
        assert_eq!(t.add(b"b2", b"b").unwrap(), Some(2), "ảnh đã xoá có thể gom lại");
        let files: Vec<PathBuf> = t.items().to_vec();
        t.clear();
        assert_eq!(t.len(), 0);
        assert!(files.iter().all(|p| !p.exists()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
