// E2E thật: chế độ "Gom ảnh" (collector).
// Giả lập "Sao chép hình ảnh" của trình duyệt bằng cách một TIẾN TRÌNH KHÁC
// (PowerShell) đặt ảnh vào clipboard, rồi kiểm tra SnapDoc tự xếp vào khay đúng
// thứ tự, bỏ ảnh trùng, không gom lại ảnh do chính nó chép, Copy/Lưu tất cả.
//
// Cần: bản e2e đang chạy (xem README) với WEBVIEW2 remote-debugging 9333.
// LƯU Ý: test ghi đè clipboard và mở một cửa sổ Explorer (tự đóng lại).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { attach, sleep } from "./cdp.mjs";

const rows = [];
const add = (id, name, ok, note = "") => {
  rows.push({ id, name, ok, note });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${name}${note ? "  — " + note : ""}`);
};

const ps = (script) => {
  const r = spawnSync("powershell", ["-NoProfile", "-STA", "-Command", script], { encoding: "utf8" });
  return (r.stdout || "").trim();
};

/** Ảnh w×h một màu, đặt vào clipboard từ tiến trình khác (như Chrome "Sao chép hình ảnh"). */
const putImage = (w, h, rgb) =>
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
$b = New-Object System.Drawing.Bitmap ${w},${h}; $g=[System.Drawing.Graphics]::FromImage($b);
$g.Clear([System.Drawing.Color]::FromArgb(${rgb.join(",")})); $g.Dispose();
[System.Windows.Forms.Clipboard]::SetImage($b); "ok"`);

/** Kích thước các file trong danh sách file của clipboard, theo thứ tự. */
const clipFileSizes = () =>
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing;
[System.Windows.Forms.Clipboard]::GetFileDropList() | ForEach-Object { $i=[System.Drawing.Image]::FromFile($_); "$($i.Width)x$($i.Height)"; $i.Dispose() }`)
    .split(/\r?\n/)
    .filter(Boolean);

const dirSizes = (dir) =>
  ps(`Add-Type -AssemblyName System.Drawing;
Get-ChildItem -LiteralPath '${dir.replace(/'/g, "''")}' -Filter *.png | Sort-Object Name | ForEach-Object { $i=[System.Drawing.Image]::FromFile($_.FullName); "$($_.Name):$($i.Width)x$($i.Height)"; $i.Dispose() }`)
    .split(/\r?\n/)
    .filter(Boolean);

const bar = await attach("capture-bar");
const state = () => bar.invoke("collector_state");

try {
  await bar.invoke("collector_clear");
  await bar.invoke("collector_set_enabled", { enabled: false });

  // 1. Đang TẮT → không gom
  putImage(50, 50, [10, 10, 10]);
  await sleep(1200);
  add("COL-01", "Tắt gom ảnh thì không gom", (await state()).count === 0);

  // 2. Bật → gom 3 ảnh theo thứ tự B, A, C
  const on = await bar.invoke("collector_set_enabled", { enabled: true });
  add("COL-02", "Bật gom ảnh", on.enabled === true);
  putImage(200, 200, [40, 180, 60]); // B
  await sleep(1200);
  putImage(300, 100, [220, 40, 40]); // A
  await sleep(1200);
  putImage(100, 300, [40, 80, 220]); // C
  await sleep(1200);
  const s3 = await state();
  add("COL-03", "Gom đủ 3 ảnh", s3.count === 3, `count=${s3.count}`);

  // 3. Chép lại ảnh trùng → không thêm
  putImage(300, 100, [220, 40, 40]);
  await sleep(1200);
  add("COL-04", "Bỏ qua ảnh trùng", (await state()).count === 3);

  // 4. Copy tất cả → clipboard có 3 file đúng thứ tự; không tự gom lại chính nó
  await bar.invoke("collector_copy_all");
  await sleep(1500);
  const sizes = clipFileSizes();
  add("COL-05", "Copy tất cả: 3 file đúng thứ tự B, A, C", sizes.join(",") === "200x200,300x100,100x300", sizes.join(","));
  add("COL-06", "Không gom lại ảnh do SnapDoc tự chép", (await state()).count === 3);

  // 5. Lưu tất cả → thư mục mới, 001..003 đúng thứ tự
  const dir = await bar.invoke("collector_save_all");
  const saved = fs.existsSync(dir) ? dirSizes(dir) : [];
  add(
    "COL-07",
    "Lưu tất cả: 001–003 đúng thứ tự",
    saved.join(",") === "001.png:200x200,002.png:300x100,003.png:100x300",
    `${dir} → ${saved.join(",")}`,
  );
  await sleep(1500);
  ps(`(New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.LocationURL -like '*${encodeURI(
    dir.split(/[\\/]/).pop(),
  )}*' } | ForEach-Object { $_.Quit() }`);

  // 6. Bỏ ảnh cuối / Xoá khay / Tắt
  add("COL-08", "Bỏ ảnh cuối", (await bar.invoke("collector_remove_last")).count === 2);
  add("COL-09", "Xoá khay", (await bar.invoke("collector_clear")).count === 0);
  await bar.invoke("collector_set_enabled", { enabled: false });
  putImage(60, 60, [1, 2, 3]);
  await sleep(1200);
  add("COL-10", "Tắt lại thì ngừng gom", (await state()).count === 0);
} catch (err) {
  add("COL-ERR", "Kịch bản s17 gặp lỗi runtime", false, String(err));
}

const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed}/${rows.length} PASS`);
process.exit(failed ? 1 : 0);
