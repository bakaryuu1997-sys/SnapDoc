import McpTab from "./McpTab";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ipc,
  type Settings as S,
  type UpdateInfo,
  type RecompressProgress,
  type RecompressResult,
} from "../../lib/ipc";

export default function Settings() {
  const { t, i18n } = useTranslation();
  const [s, setS] = useState<S | null>(null);
  const [perm, setPerm] = useState<boolean | null>(null);
  const [permRequested, setPermRequested] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "err">("idle");
  const [shortcutMsg, setShortcutMsg] = useState<"ok" | "err" | null>(null);
  const [hotkeyWarning, setHotkeyWarning] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<"idle" | "checking" | "installing" | "err">("idle");
  const [updateErr, setUpdateErr] = useState<string | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [recompressing, setRecompressing] = useState(false);
  const [recompressProgress, setRecompressProgress] = useState<RecompressProgress | null>(null);
  const [recompressResult, setRecompressResult] = useState<RecompressResult | null>(null);

  useEffect(() => {
    const unlisten = listen<RecompressProgress>("snapdoc:recompress-progress", (e) => {
      setRecompressProgress(e.payload);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const handleStartRecompress = async () => {
    setRecompressing(true);
    setRecompressProgress(null);
    setRecompressResult(null);
    try {
      const res = await ipc.startRecompressLibrary();
      setRecompressResult(res);
    } catch (err) {
      alert(String(err));
    } finally {
      setRecompressing(false);
    }
  };

  const handleCancelRecompress = async () => {
    await ipc.cancelRecompressLibrary();
  };
  const [activeTab, setActiveTab] = useState<"general" | "shortcuts" | "recording" | "permissions" | "cloud" | "agent">(() => {
    try {
      const p = new URLSearchParams(window.location.search).get("tab");
      if (p === "shortcuts" || p === "general" || p === "recording" || p === "permissions" || p === "cloud" || p === "agent") {
        return p;
      }
    } catch {}
    return "general";
  });

  // Các key đã đổi nhưng chưa ghi (gộp nhiều lần gõ). Chỉ gửi ĐÚNG những key này cho backend
  // (`patch_settings`) — không ghi đè cả object bằng bản chụp cũ nên không làm mất thay đổi
  // do cửa sổ khác (thanh chụp…) hoặc backend (lastRecordRegion…) vừa ghi.
  const pendingRef = useRef<Partial<S> | null>(null);
  // Riêng phím tắt: sau khi ghi còn phải `reloadShortcuts()`, nên không dùng chung với pendingRef
  // (timer kia có thể đã ghi hộ và xoá mất bản vá → phím tắt không được đăng ký lại).
  const pendingShortcutsRef = useRef<Partial<S> | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shortcutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Initialize output modes and shortcuts with translations
  const OUTPUTS = [
    { id: "editor" as const,    label: t("outputs.editor") },
    { id: "clipboard" as const, label: t("outputs.clipboard") },
    { id: "save" as const,      label: t("outputs.save") },
    { id: "save_copy" as const, label: t("outputs.save_copy") },
    { id: "copy_editor" as const, label: t("outputs.copy_editor") },
  ];

  const SHORTCUT_KEYS: { key: string; label: string; hint?: string }[] = [
    { key: "quick",       label: t("shortcuts.quick"),       hint: t("shortcuts.quickHint") },
    { key: "record",      label: t("shortcuts.record"),      hint: t("shortcuts.recordHint") },
    { key: "captureBar",  label: t("shortcuts.captureBar"),  hint: t("shortcuts.captureBarHint") },
    { key: "full",        label: t("shortcuts.full"),        hint: t("shortcuts.fullHint") },
    { key: "region",      label: t("shortcuts.region"),      hint: t("shortcuts.regionHint") },
    { key: "window",      label: t("shortcuts.window"),      hint: t("shortcuts.windowHint") },
    { key: "all",         label: t("shortcuts.all"),         hint: t("shortcuts.allHint") },
    { key: "captureCopy", label: t("shortcuts.captureCopy"), hint: t("shortcuts.captureCopyHint") },
    { key: "scroll",      label: t("shortcuts.scroll"),      hint: t("shortcuts.scrollHint") },
    { key: "textGrab",    label: t("shortcuts.textGrab"),    hint: t("shortcuts.textGrabHint") },
    { key: "textGrabRedo", label: t("shortcuts.textGrabRedo"), hint: t("shortcuts.textGrabRedoHint") },
    { key: "textGrabJa",  label: t("shortcuts.textGrabJa"),  hint: t("shortcuts.textGrabJaHint") },
    { key: "textGrabVi",  label: t("shortcuts.textGrabVi"),  hint: t("shortcuts.textGrabViHint") },
    { key: "collectorToggle", label: t("shortcuts.collectorToggle"), hint: t("shortcuts.collectorToggleHint") },
  ];

  useEffect(() => {
    ipc.getSettings().then(async (loaded) => {
      const defaults: Record<string, string> = {
        quick:       "CmdOrCtrl+Shift+Q",
        record:      "CmdOrCtrl+Shift+7",
        captureBar:  "CmdOrCtrl+Shift+5",
        full:        "CmdOrCtrl+Shift+1",
        region:      "CmdOrCtrl+Shift+2",
        window:      "CmdOrCtrl+Shift+3",
        all:         "CmdOrCtrl+Shift+4",
        captureCopy: "CmdOrCtrl+Shift+C",
        scroll:      "CmdOrCtrl+Shift+6",
        textGrab:    "CmdOrCtrl+Shift+T",
        textGrabRedo: "CmdOrCtrl+Shift+Y",
        textGrabJa:  "",
        textGrabVi:  "",
        collectorToggle: "CmdOrCtrl+Alt+G",
      };
      loaded.shortcuts = { ...defaults, ...(loaded.shortcuts ?? {}) };
      if (!loaded.saveDir) loaded.saveDir = await ipc.defaultSaveDir();
      setS(loaded);
    });
    ipc.checkPermission().then(setPerm);
    ipc.getHotkeyWarning().then(setHotkeyWarning).catch(() => {});
    ipc.getPendingUpdate().then((info) => {
      if (info?.available) setUpdateInfo(info);
    });
    // Query ngay lúc mount — xử lý trường hợp update đã cài xong trước khi Settings mở
    ipc.getUpdateReady().then((ready) => {
      if (ready) setUpdateReady(true);
    });
    // Lấy version thực từ Tauri app metadata
    if ("__TAURI_INTERNALS__" in window) {
      import("@tauri-apps/api/app").then(({ getVersion }) =>
        getVersion().then(setAppVersion).catch(() => {})
      );
    }

    // Sync lại settings khi có window khác (vd: CaptureBar) thay đổi defaultOutput.
    // Chỉ áp dụng các field không đang được user chỉnh trong Settings để tránh
    // ghi đè thao tác đang diễn ra (debounce). Field quan trọng nhất: defaultOutput.
    const unlistenSettings = listen<Record<string, unknown>>("settings-changed", (e) => {
      setS((prev) => {
        if (!prev) return prev;
        // Chỉ cập nhật defaultOutput từ bên ngoài nếu pending debounce không đang chạy
        // (pendingRef.current null = không có thay đổi chưa lưu từ Settings UI).
        if (pendingRef.current !== null || pendingShortcutsRef.current !== null) return prev;
        const incoming = e.payload?.defaultOutput as S["defaultOutput"] | undefined;
        if (incoming && incoming !== prev.defaultOutput) {
          return { ...prev, defaultOutput: incoming };
        }
        return prev;
      });
    });

    // Lắng nghe khi background update đã cài xong → hiện banner khởi động lại
    const unlistenUpdateReady = listen<string>("update-ready-to-relaunch", () => {
      setUpdateReady(true);
    });

    return () => {
      unlistenSettings.then((fn) => fn());
      unlistenUpdateReady.then((fn) => fn());
    };
  }, []);

  // Kiểm tra lại quyền khi cửa sổ được focus lại — user thường sang System
  // Settings bật quyền rồi quay về, không cần đóng/mở lại Settings.
  useEffect(() => {
    const recheck = () => {
      ipc.checkPermission().then(setPerm).catch(() => {});
    };
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, []);

  if (!s) return <div className="solid-bg" style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)" }}>{t("common.loading")}</div>;

  const persist = async (patch: Partial<S>) => {
    setSaveStatus("saving");
    try {
      await ipc.patchSettings(patch);
      setSaveStatus("saved");
      window.setTimeout(() => setSaveStatus("idle"), 1500);
    } catch {
      setSaveStatus("err");
      window.setTimeout(() => setSaveStatus("idle"), 2500);
    }
  };

  const persistDebounced = (patch: Partial<S>, delay = 600) => {
    pendingRef.current = { ...(pendingRef.current ?? {}), ...patch };
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    setSaveStatus("saving");
    debounceTimer.current = setTimeout(async () => {
      const val = pendingRef.current;
      if (!val) return;
      pendingRef.current = null;
      try {
        await ipc.patchSettings(val);
        setSaveStatus("saved");
        window.setTimeout(() => setSaveStatus("idle"), 1500);
      } catch {
        setSaveStatus("err");
        window.setTimeout(() => setSaveStatus("idle"), 2500);
      }
    }, delay);
  };

  const persistShortcutsDebounced = (patch: Partial<S>) => {
    pendingShortcutsRef.current = { ...(pendingShortcutsRef.current ?? {}), ...patch };
    if (shortcutTimer.current) clearTimeout(shortcutTimer.current);
    setSaveStatus("saving");
    shortcutTimer.current = setTimeout(async () => {
      const val = pendingShortcutsRef.current;
      if (!val) return;
      pendingShortcutsRef.current = null;
      try {
        await ipc.patchSettings(val);
        setSaveStatus("saved");
        window.setTimeout(() => setSaveStatus("idle"), 1500);
        await ipc.reloadShortcuts();
        setShortcutMsg("ok");
        setHotkeyWarning(null); // user vừa đăng ký lại thành công — cảnh báo lúc khởi động hết hiệu lực
      } catch {
        setSaveStatus("err");
        setShortcutMsg("err");
      }
      window.setTimeout(() => setShortcutMsg(null), 2500);
    }, 800);
  };

  const update = (patch: Partial<S>, opts?: { debounce?: boolean; shortcuts?: boolean }) => {
    const next = { ...s, ...patch };
    setS(next);
    if (opts?.shortcuts) persistShortcutsDebounced(patch);
    else if (opts?.debounce) persistDebounced(patch);
    else persist(patch);
  };

  const pickDir = async () => {
    const dir = await open({ directory: true });
    if (typeof dir === "string") update({ saveDir: dir });
  };

  const handleCheckUpdate = async () => {
    setUpdateStatus("checking");
    setUpdateErr(null);
    try {
      const info = await ipc.checkUpdate();
      setUpdateInfo(info);
      setUpdateStatus("idle");
    } catch (e) {
      const msg = String(e);
      if (msg.includes("404") || msg.includes("No releases") || msg.includes("not found")) {
        setUpdateInfo({ available: false, version: "", currentVersion: "" });
        setUpdateStatus("idle");
      } else {
        setUpdateErr(msg);
        setUpdateStatus("err");
        window.setTimeout(() => setUpdateStatus("idle"), 4000);
      }
    }
  };

  const handleInstall = async () => {
    setUpdateStatus("installing");
    setUpdateErr(null);
    try {
      await ipc.installUpdate();
    } catch (e) {
      setUpdateErr(String(e));
      setUpdateStatus("err");
      window.setTimeout(() => setUpdateStatus("idle"), 4000);
    }
  };

  return (
    <div className="solid-bg" style={page}>

      {/* ── Header ── */}
      <div style={header}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
          <span style={appName}>SnapDoc</span>
          <span style={versionBadge}>{appVersion ? `v${appVersion}` : "…"}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {updateInfo?.available && (
            <span style={updateDot} title={t("updates.updateAvailable", { version: updateInfo.version })}>🆕</span>
          )}
          <button
            style={{
              ...updateBtn,
              ...(updateReady ? restartBtnStyle : {}),
            }}
            disabled={updateStatus === "checking" || updateStatus === "installing"}
            onClick={updateReady ? () => ipc.restartApp() : (updateInfo?.available ? handleInstall : handleCheckUpdate)}
          >
            {updateReady                           ? t("updates.restart") :
             updateStatus === "checking"           ? t("updates.checkingUpdates")             :
             updateStatus === "installing"         ? t("updates.installing")              :
             updateInfo?.available                 ? `${t("updates.installAvailable")}${updateInfo.version}` :
             t("updates.checkUpdates")}
          </button>
        </div>
      </div>

      {/* ── Navigation Tabs ── */}
      <div style={tabBar}>
        <button
          style={{ ...tabBtn, ...(activeTab === "general" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("general")}
        >
          <span>⚙️</span>
          <span>{t("settings.tabGeneral", "Chung")}</span>
        </button>
        <button
          style={{ ...tabBtn, ...(activeTab === "shortcuts" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("shortcuts")}
        >
          <span>⌨️</span>
          <span>{t("settings.tabShortcuts", "Phím tắt")}</span>
        </button>
        <button
          style={{ ...tabBtn, ...(activeTab === "recording" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("recording")}
        >
          <span>🎥</span>
          <span>{t("settings.tabRecording", "Quay video")}</span>
        </button>
        <button
          style={{ ...tabBtn, ...(activeTab === "permissions" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("permissions")}
        >
          <span>🔒</span>
          <span>{t("settings.tabPermissions", "Quyền hạn")}</span>
        </button>
        <button
          style={{ ...tabBtn, ...(activeTab === "cloud" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("cloud")}
        >
          <span>☁️</span>
          <span>{t("settings.tabCloud", "Chia sẻ")}</span>
        </button>
        <button
          style={{ ...tabBtn, ...(activeTab === "agent" ? tabBtnActive : null) }}
          onClick={() => setActiveTab("agent")}
          data-testid="tab-agent"
        >
          <span>🤖</span>
          <span>{t("settings.tabAgent", "AI Agent")}</span>
        </button>
      </div>

      {/* ── Scrollable body ── */}
      <div style={body}>

        {/* Update banners — nằm trong scroll area */}
        {updateStatus === "err" && (
          <div style={errBanner}>⚠ {updateErr || t("updates.networkError")}</div>
        )}
        {updateReady && (
          <div style={restartBanner}>
            <span>✅ {t("updates.updateInstalled")}</span>
            <button style={restartBannerBtn} onClick={() => ipc.restartApp()}>
              {t("updates.restartNow")}
            </button>
          </div>
        )}
        {!updateReady && updateStatus === "idle" && updateInfo && !updateInfo.available && (
          <div style={successBanner}>✓ {t("updates.latestVersion")}</div>
        )}
        {!updateReady && updateInfo?.available && (
          <div style={infoBanner}>
            {t("updates.availableUpdate")}<strong>v{updateInfo.version}</strong>{t("updates.available")}v{updateInfo.version}{t("updates.availableEnd")}
          </div>
        )}

                {/* ── TAB 1: GENERAL ── */}
        {activeTab === "general" && (
          <>
            {/* SAVE FILE */}
            <Card title={t("settings.saveFile")}>
              <Field label={t("settings.saveDirLabel")}>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    style={{ flex: 1, minWidth: 0 }}
                    value={s.saveDir}
                    onChange={(e) => update({ saveDir: e.target.value }, { debounce: true })}
                  />
                  <button style={smallBtn} onClick={pickDir}>{t("settings.chooseDir")}</button>
                </div>
              </Field>
              <Field label={t("settings.imageFormat")}>
                <select
                  value={s.format ?? "png"}
                  onChange={(e) => update({ format: e.target.value as "png" | "jpg" | "webp" })}
                >
                  <option value="png">PNG ({t("settings.formatPngLossless")})</option>
                  <option value="jpg">JPG ({t("settings.formatJpgCompressed")})</option>
                  <option value="webp">WebP ({t("settings.formatWebpLossless")})</option>
                </select>
              </Field>

              {s.format === "jpg" && (
                <Field label={t("settings.jpgQuality")}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <input
                      type="range"
                      min={50}
                      max={100}
                      value={s.jpgQuality ?? 90}
                      onChange={(e) => update({ jpgQuality: Number(e.target.value) }, { debounce: true })}
                      style={{ flex: 1 }}
                    />
                    <span style={{ minWidth: 36, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {s.jpgQuality ?? 90}%
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
                    {t("settings.jpgQualityHint")}
                  </div>
                </Field>
              )}

              <Field label={t("settings.defaultBehavior")}>
                <select
                  value={s.defaultOutput}
                  onChange={(e) => update({ defaultOutput: e.target.value as S["defaultOutput"] })}
                >
                  {OUTPUTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </Field>
            </Card>

            {/* STORAGE & OPTIMIZATION (T6) */}
            <Card title={t("settings.storageSection")}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 13, color: "var(--text)" }}>
                  {t("settings.recompressDesc")}
                </div>

                {!recompressing ? (
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <button style={smallBtn} onClick={handleStartRecompress}>
                      🗜️ {t("settings.recompressBtn")}
                    </button>
                    {recompressResult && (
                      <span style={{ fontSize: 12, color: "var(--accent)" }}>
                        {t("settings.recompressResult", {
                          count: recompressResult.compressedCount,
                          mb: (recompressResult.savedBytes / (1024 * 1024)).toFixed(2),
                        })}
                      </span>
                    )}
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--text-dim)" }}>
                      <span>
                        {recompressProgress
                          ? t("settings.recompressProgress", {
                              current: recompressProgress.current,
                              total: recompressProgress.total,
                              file: recompressProgress.currentFile,
                            })
                          : t("settings.recompressScanning")}
                      </span>
                      <span>
                        {recompressProgress && recompressProgress.total > 0
                          ? `${Math.round((recompressProgress.current / recompressProgress.total) * 100)}%`
                          : "0%"}
                      </span>
                    </div>

                    <div style={{ width: "100%", height: 6, background: "rgba(255,255,255,0.08)", borderRadius: 3, overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${recompressProgress && recompressProgress.total > 0 ? (recompressProgress.current / recompressProgress.total) * 100 : 0}%`,
                          height: "100%",
                          background: "var(--accent, #3b82f6)",
                          transition: "width 0.2s ease",
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                      <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
                        {recompressProgress && recompressProgress.savedBytes > 0
                          ? t("settings.recompressSavedSoFar", {
                              mb: (recompressProgress.savedBytes / (1024 * 1024)).toFixed(2),
                            })
                          : ""}
                      </span>
                      <button style={smallBtn} onClick={handleCancelRecompress}>
                        {t("settings.recompressCancelBtn")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </Card>

            {/* STARTUP */}
            <Card title={t("settings.startup")}>
              <div style={toggleRow}>
                <div>
                  <div style={toggleLabel}>{t("settings.launchAtLogin")}</div>
                  <div style={toggleDesc}>{t("settings.launchAtLoginDesc")}</div>
                </div>
                <Toggle
                  checked={s.launchAtLogin ?? true}
                  onChange={async (v) => {
                    update({ launchAtLogin: v });
                    await ipc.setAutostart(v).catch(() => {});
                  }}
                />
              </div>
            </Card>

            {/* LANGUAGE */}
            <Card title={t("settings.languageSection")}>
              <Field label={t("settings.languageLabel")}>
                <select
                  value={i18n.language}
                  onChange={(e) => {
                    const lang = e.target.value;
                    i18n.changeLanguage(lang);
                    localStorage.setItem("app-language", lang);
                    update({ language: lang });
                  }}
                >
                  <option value="en">English</option>
                  <option value="vi">Tiếng Việt</option>
                </select>
              </Field>
            </Card>
          </>
        )}

        {/* ── TAB 2: SHORTCUTS ── */}
        {activeTab === "shortcuts" && (
          <>
            {/* GLOBAL SHORTCUTS */}
            <Card title={t("settings.shortcuts")}>
              {hotkeyWarning && (
                <div style={hotkeyWarningBox}>
                  ⚠ {hotkeyWarning} — {t("settings.hotkeyWarning")}
                </div>
              )}
              <p style={hint}>
                {t("settings.shortcutHint")}
              </p>
              {SHORTCUT_KEYS.map(({ key, label: lbl, hint: h }) => (
                <ShortcutRow
                  key={key}
                  label={lbl}
                  hint={h}
                  value={s.shortcuts?.[key] ?? ""}
                  onChange={(v) => update({ shortcuts: { ...s.shortcuts, [key]: v } }, { shortcuts: true })}
                />
              ))}
              {shortcutMsg === "ok" && <div style={successInline}>✓ {t("settings.shortcutUpdated")}</div>}
              {shortcutMsg === "err" && <div style={errInline}>✕ {t("settings.shortcutError")}</div>}
            </Card>

            {/* EDITOR QUICK REFERENCE SHORTCUTS */}
            <Card title={t("settings.editorShortcuts", "PHÍM TẮT TRONG EDITOR & CANVAS")}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "4px 0" }}>
                {[
                  { key: "Ctrl + Shift + T", desc: t("settings.shortcutInstantGrab", "Trích xuất chữ siêu tốc vào Clipboard") },
                  { key: "K", desc: t("settings.shortcutCodeBlock", "Thêm khung code cú pháp đa ngôn ngữ") },
                  { key: "C", desc: t("settings.shortcutCrop", "Cắt xén khung hình (Crop)") },
                  { key: "T", desc: t("settings.shortcutLiveText", "Bật/Tắt Live Text OCR") },
                  { key: "Esc", desc: t("settings.shortcutEscape", "Thoát công cụ / Hủy thao tác") },
                ].map((item) => (
                  <div
                    key={item.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "6px 8px",
                      borderRadius: 6,
                      background: "rgba(255, 255, 255, 0.03)",
                    }}
                  >
                    <span style={{ fontSize: 13, color: "var(--text)" }}>{item.desc}</span>
                    <kbd
                      style={{
                        padding: "2px 8px",
                        borderRadius: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        background: "var(--bg-elevated)",
                        border: "1px solid var(--border)",
                        color: "#93c5fd",
                      }}
                    >
                      {item.key}
                    </kbd>
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}

        {/* ── TAB 3: RECORDING ── */}
        {activeTab === "recording" && (
          <Card title={t("settings.recording")}>
            <Field label={t("settings.audioLabel")}>
              <select
                value={s.recordAudioSource ?? "off"}
                onChange={(e) => update({ recordAudioSource: e.target.value as S["recordAudioSource"] })}
              >
                <option value="off">{t("settings.audioOff")}</option>
                <option value="mic">{t("settings.audioMic")}</option>
                <option value="system">{t("settings.audioSystem")}</option>
                <option value="both">{t("settings.audioBoth")}</option>
              </select>
            </Field>
            <p style={hint}>
              {t("settings.audioHint")}
            </p>
            <div style={{ ...toggleRow, marginTop: 16 }}>
              <div>
                <div style={toggleLabel}>{t("settings.recordSelf")}</div>
                <div style={toggleDesc}>{t("settings.recordSelfDesc")}</div>
              </div>
              <Toggle
                checked={s.recordSelf ?? false}
                onChange={(v) => update({ recordSelf: v })}
              />
            </div>

            <div style={{ ...toggleRow, marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
              <div>
                <div style={toggleLabel}>{t("settings.showKeystrokes")}</div>
                <div style={toggleDesc}>{t("settings.showKeystrokesDesc")}</div>
              </div>
              <Toggle
                checked={s.recordShowKeystrokes ?? false}
                onChange={async (v) => {
                  update({ recordShowKeystrokes: v });
                  if (v) {
                    const ok = await ipc.checkAccessibilityPermission().catch(() => true);
                    if (!ok) {
                      await ipc.requestAccessibilityPermission().catch(() => {});
                    }
                  }
                }}
              />
            </div>

            <div style={{ ...toggleRow, marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
              <div>
                <div style={toggleLabel}>{t("settings.showClicks")}</div>
                <div style={toggleDesc}>{t("settings.showClicksDesc")}</div>
              </div>
              <Toggle
                checked={s.recordShowClicks ?? true}
                onChange={async (v) => {
                  update({ recordShowClicks: v });
                  if (v) {
                    const ok = await ipc.checkAccessibilityPermission().catch(() => true);
                    if (!ok) {
                      await ipc.requestAccessibilityPermission().catch(() => {});
                    }
                  }
                }}
              />
            </div>
          </Card>
        )}

        {/* ── TAB 4: PERMISSIONS ── */}
        {activeTab === "permissions" && (
          <Card title={t("settings.permissions")}>
            <div style={permRow}>
              <div>
                <div style={permLabel}>{t("settings.screenRecording")}</div>
                <div style={permDesc}>{t("settings.screenRecordingDesc")}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {perm === false && (
                  <button
                    style={smallBtn}
                    onClick={async () => {
                      const ok = await ipc.requestScreenPermission().catch(() => false);
                      setPermRequested(!ok);
                      if (ok) setPerm(true);
                      else ipc.checkPermission().then(setPerm).catch(() => {});
                    }}
                  >
                    {t("settings.requestPermission")}
                  </button>
                )}
                <PermBadge granted={perm} />
              </div>
            </div>
            {perm === false && permRequested && (
              <div style={{ ...permDesc, marginTop: 8 }}>{t("settings.requestPermissionHint")}</div>
            )}
          </Card>
        )}

        {/* ── TAB 5: CLOUD SHARE (Google Drive) ── */}
        {activeTab === "cloud" && <CloudShareTab s={s} update={update} />}
        {activeTab === "agent" && <McpTab />}
      </div>

      {/* ── Footer ── */}
      <div style={footer}>
        <SaveStatus status={saveStatus} />
      </div>

    </div>
  );
}

/* ── Sub-components ── */

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={card}>
      <div style={cardTitle}>{title}</div>
      <div style={cardBody}>{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={fieldWrap}>
      <label style={fieldLabel}>{label}</label>
      {children}
    </div>
  );
}

/** Tab "Chia sẻ" — kết nối Google Drive của chính người dùng (OAuth2, chuẩn
 * installed-app loopback, xem `drive.rs`) để dùng tính năng "Chia sẻ qua
 * Drive" ở History/Editor. Client ID/Secret lưu trong settings.json (cục bộ
 * máy người dùng) — KHÔNG gửi đi đâu ngoài trực tiếp tới Google. */
function CloudShareTab({ s, update }: { s: S; update: (patch: Partial<S>, opts?: { debounce?: boolean }) => void }) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    ipc.driveIsConnected().then(setConnected).catch(() => setConnected(false));
  }, []);

  const canConnect = !!(s.driveClientId?.trim() && s.driveClientSecret?.trim());

  const handleConnect = async () => {
    if (!canConnect || connecting) return;
    setConnecting(true);
    setError(null);
    try {
      await ipc.driveConnect(s.driveClientId!.trim(), s.driveClientSecret!.trim());
      setConnected(true);
    } catch (e) {
      setError(String(e));
      setConnected(false);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await ipc.driveDisconnect().catch(() => {});
    setConnected(false);
  };

  return (
    <>
      <Card title="Cloud Share — Google Drive của bạn">
        <div style={{ fontSize: 12.5, color: "var(--text-dim)", lineHeight: 1.6, marginBottom: 10 }}>
          Kết nối tài khoản Google Drive của chính bạn để chia sẻ ảnh/video đã lưu qua 1 đường link,
          không cần tài khoản thứ ba. SnapDoc chỉ xin quyền với file do chính nó tạo ra trên Drive
          (<code>drive.file</code>) — không đọc được các file khác trong Drive của bạn.
        </div>

        <button
          style={{ ...smallBtn, marginBottom: 10 }}
          onClick={() => setShowGuide((v) => !v)}
        >
          {showGuide ? "Ẩn hướng dẫn lấy Client ID" : "📖 Hướng dẫn lấy Client ID / Secret"}
        </button>
        {showGuide && (
          <ol style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.8, paddingLeft: 18, marginBottom: 12 }}>
            <li>Vào <strong>console.cloud.google.com</strong> → tạo 1 project mới (hoặc dùng project có sẵn).</li>
            <li>Vào <strong>APIs &amp; Services → Library</strong>, tìm bật <strong>Google Drive API</strong>.</li>
            <li>Vào <strong>APIs &amp; Services → OAuth consent screen</strong>: chọn "External", điền tên app
              (vd "SnapDoc"), lưu. Ở mục "Test users", thêm đúng email Gmail bạn sẽ dùng để kết nối.</li>
            <li>Vào <strong>APIs &amp; Services → Credentials → Create Credentials → OAuth client ID</strong>,
              chọn loại <strong>"Desktop app"</strong>, đặt tên tuỳ ý, bấm Create.</li>
            <li>Copy <strong>Client ID</strong> và <strong>Client Secret</strong> vừa hiện ra, dán vào 2 ô bên dưới.</li>
          </ol>
        )}

        <Field label="Client ID">
          <input
            style={{ width: "100%" }}
            placeholder="xxxxxxxxxx.apps.googleusercontent.com"
            value={s.driveClientId ?? ""}
            onChange={(e) => update({ driveClientId: e.target.value }, { debounce: true })}
          />
        </Field>
        <Field label="Client Secret">
          <input
            style={{ width: "100%" }}
            type="password"
            placeholder="GOCSPX-..."
            value={s.driveClientSecret ?? ""}
            onChange={(e) => update({ driveClientSecret: e.target.value }, { debounce: true })}
          />
        </Field>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
          {connected ? (
            <>
              <span style={{ fontSize: 12.5, color: "#34d399", fontWeight: 600 }}>✓ Đã kết nối Google Drive</span>
              <button style={smallBtn} onClick={handleDisconnect}>Ngắt kết nối</button>
            </>
          ) : (
            <button style={smallBtn} onClick={handleConnect} disabled={!canConnect || connecting}>
              {connecting ? "Đang chờ đăng nhập trên trình duyệt…" : "Kết nối Google Drive"}
            </button>
          )}
        </div>
        {!canConnect && !connected && (
          <div style={{ fontSize: 11.5, color: "var(--text-dim)", marginTop: 6 }}>
            Điền đủ Client ID và Client Secret ở trên để bật nút kết nối.
          </div>
        )}
        {error && <div style={{ ...errBanner, marginTop: 10 }}>⚠ {error}</div>}
      </Card>
    </>
  );
}

function ShortcutRow({ label, hint, value, onChange }: {
  label: string; hint?: string; value: string; onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const startRecording = async () => {
    await ipc.suspendShortcuts().catch(() => {});
    setRecording(true);
    // focus input ẩn để nhận keyboard events
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const stopRecording = async () => {
    setRecording(false);
    inputRef.current?.blur();
    await ipc.resumeShortcuts().catch(() => {});
  };

  const keyEventToShortcut = (e: React.KeyboardEvent): string | null => {
    const mods: string[] = [];
    if (e.metaKey || e.ctrlKey) mods.push("CmdOrCtrl");
    if (e.altKey)               mods.push("Alt");
    if (e.shiftKey)             mods.push("Shift");

    const ignoredKeys = new Set([
      "Control", "Meta", "Alt", "Shift",
      "CapsLock", "NumLock", "ScrollLock", "Fn", "FnLock",
    ]);
    if (ignoredKeys.has(e.key)) return null;
    if (mods.length === 0) return null;

    let key = e.key;
    if (key.length === 1) key = key.toUpperCase();
    else {
      const map: Record<string, string> = {
        " ": "Space", "ArrowUp": "Up", "ArrowDown": "Down",
        "ArrowLeft": "Left", "ArrowRight": "Right",
        "Escape": "Escape", "Enter": "Return", "Tab": "Tab",
        "Backspace": "Backspace", "Delete": "Delete",
        "Home": "Home", "End": "End", "PageUp": "PageUp", "PageDown": "PageDown",
        "F1":"F1","F2":"F2","F3":"F3","F4":"F4","F5":"F5","F6":"F6",
        "F7":"F7","F8":"F8","F9":"F9","F10":"F10","F11":"F11","F12":"F12",
      };
      key = map[e.key] ?? e.key;
    }
    return [...mods, key].join("+");
  };

  const handleKeyDown = async (e: React.KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      onChange("");
      await stopRecording();
      return;
    }
    if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      await stopRecording();
      return;
    }

    const combo = keyEventToShortcut(e);
    if (combo) {
      onChange(combo);
      await stopRecording();
    }
  };

  const display = (v: string) => {
    if (!v) return null;
    const parts = v.replace("CmdOrCtrl", "⌘/Ctrl").replace("Alt", "⌥").replace("Shift", "⇧").split("+");
    return parts.map((p, i) => (
      <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
        {i > 0 && <span style={{ color: "var(--text-dim)", fontSize: 10, margin: "0 1px" }}>+</span>}
        <kbd style={kbdStyle}>{p}</kbd>
      </span>
    ));
  };

  return (
    <div style={scRow}>
      <div style={scLeft}>
        <span style={scLabel}>{label}</span>
        {hint && <span style={scHint}>{hint}</span>}
      </div>

      {/* Hidden input nhận keyboard events thực sự */}
      <input
        ref={inputRef}
        style={scHiddenInput}
        readOnly
        onKeyDown={handleKeyDown}
        onBlur={() => { if (recording) stopRecording(); }}
      />

      {/* Visual recorder */}
      <div
        style={{
          ...scRecorder,
          ...(recording ? scRecorderActive : {}),
          ...(!value && !recording ? scRecorderEmpty : {}),
        }}
        onMouseDown={(e) => {
          e.preventDefault();
          if (!recording) startRecording();
        }}
      >
        {recording ? (
          <span style={{ color: "var(--accent)", fontSize: 11 }}>{t("settings.recordingText")}</span>
        ) : value ? (
          <span style={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", justifyContent: "center" }}>
            {display(value)}
          </span>
        ) : (
          <span style={{ color: "var(--text-dim)", fontSize: 11 }}>{t("settings.clickToSet")}</span>
        )}
      </div>

      {value && !recording && (
        <button
          style={clearBtn}
          title={t("settings.clearShortcut")}
          onMouseDown={async (e) => { e.preventDefault(); onChange(""); }}
        >×</button>
      )}
    </div>
  );
}

function PermBadge({ granted }: { granted: boolean | null }) {
  const { t } = useTranslation();
  if (granted === null) return <span style={permPending}>{t("settings.checkPermissions")}</span>;
  return granted
    ? <span style={permGranted}>✓ {t("settings.permGranted")}</span>
    : <span style={permDenied}>✕ {t("settings.permDenied")}</span>;
}

function SaveStatus({ status }: { status: "idle" | "saving" | "saved" | "err" }) {
  const { t } = useTranslation();
  if (status === "idle") return <span style={footerText}>{t("settings.autoSave")}</span>;
  const map = {
    saving: { text: t("settings.saving"),  color: "var(--text-dim)" },
    saved:  { text: t("settings.saved"),   color: "#22c55e" },
    err:    { text: t("settings.saveFailed"),  color: "var(--danger)" },
  } as const;
  return <span style={{ ...footerText, color: map[status].color }}>{map[status].text}</span>;
}

/* ── Styles ── */

const page: React.CSSProperties = {
  height: "100%",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",  // page itself clips, body inside scrolls
};

const header: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "14px 16px 10px",
  flexShrink: 0,
};

const appName: React.CSSProperties = {
  fontSize: 17,
  fontWeight: 700,
  letterSpacing: "-0.3px",
};

const versionBadge: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
  fontWeight: 400,
};

const updateBtn: React.CSSProperties = {
  padding: "5px 12px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
  color: "var(--text)",
  fontSize: 12,
  fontWeight: 500,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const updateDot: React.CSSProperties = {
  fontSize: 16,
};

const body: React.CSSProperties = {
  flex: "1 1 0",
  minHeight: 0,
  overflowY: "auto",
  overflowX: "hidden",
  padding: "4px 12px 20px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const footer: React.CSSProperties = {
  padding: "8px 16px",
  borderTop: "1px solid var(--border)",
  textAlign: "center",
  flexShrink: 0,
};

const footerText: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
};

// Cards
const card: React.CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: 8,
  overflow: "hidden",
  flexShrink: 0,   // không bị ép nhỏ khi body scroll
};

const cardTitle: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.08em",
  color: "var(--text-dim)",
  padding: "8px 12px 6px",
  background: "var(--bg-elevated)",
  borderBottom: "1px solid var(--border)",
};

const cardBody: React.CSSProperties = {
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

// Fields
const fieldWrap: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

const fieldLabel: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
};

const hint: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  lineHeight: 1.5,
  marginBottom: 2,
};

const scRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "5px 0",
  borderBottom: "1px solid var(--border)",
  position: "relative",
};

const scLeft: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
};

const scLabel: React.CSSProperties = {
  fontSize: 13,
  display: "block",
};

const scHint: React.CSSProperties = {
  fontSize: 10,
  color: "var(--text-dim)",
  display: "block",
  marginTop: 1,
};

const scRecorder: React.CSSProperties = {
  minWidth: 150,
  height: 30,
  padding: "0 10px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  outline: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
};

const scRecorderActive: React.CSSProperties = {
  border: "1px solid var(--accent)",
  boxShadow: "0 0 0 2px var(--accent)30",
  background: "var(--bg)",
};

const scRecorderEmpty: React.CSSProperties = {
  border: "1px dashed var(--border)",
};

const kbdStyle: React.CSSProperties = {
  display: "inline-block",
  padding: "1px 5px",
  borderRadius: 4,
  border: "1px solid var(--border)",
  background: "var(--bg)",
  fontSize: 11,
  fontFamily: "ui-monospace, monospace",
  lineHeight: 1.5,
};

const clearBtn: React.CSSProperties = {
  width: 20,
  height: 20,
  borderRadius: 10,
  border: "none",
  background: "var(--bg-elevated)",
  color: "var(--text-dim)",
  fontSize: 14,
  lineHeight: 1,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  padding: 0,
};

// Input thực để capture keyboard — ẩn hoàn toàn nhưng vẫn focusable
const scHiddenInput: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  opacity: 0,
  pointerEvents: "none",
  border: "none",
  padding: 0,
  margin: 0,
  overflow: "hidden",
};

// Permissions
const permRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};

const permLabel: React.CSSProperties = { fontSize: 13 };

const permDesc: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  marginTop: 2,
};

const permGranted: React.CSSProperties = {
  fontSize: 12,
  color: "#22c55e",
  background: "#22c55e18",
  border: "1px solid #22c55e44",
  borderRadius: 4,
  padding: "3px 8px",
  whiteSpace: "nowrap",
};

const permDenied: React.CSSProperties = {
  fontSize: 12,
  color: "var(--danger)",
  background: "#ef444418",
  border: "1px solid #ef444440",
  borderRadius: 4,
  padding: "3px 8px",
  whiteSpace: "nowrap",
};

const permPending: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-dim)",
};

// Banners
const errBanner: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: 6,
  fontSize: 12,
  color: "var(--danger)",
  background: "#ef444415",
  border: "1px solid #ef444430",
};

const successBanner: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: 6,
  fontSize: 12,
  color: "#22c55e",
  background: "#22c55e15",
  border: "1px solid #22c55e30",
};

const infoBanner: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: 6,
  fontSize: 12,
  color: "#f59e0b",
  background: "#f59e0b15",
  border: "1px solid #f59e0b30",
};

const restartBanner: React.CSSProperties = {
  padding: "10px 12px",
  borderRadius: 6,
  fontSize: 12,
  color: "#22c55e",
  background: "#22c55e15",
  border: "1px solid #22c55e30",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
};

const restartBannerBtn: React.CSSProperties = {
  padding: "5px 12px",
  borderRadius: 6,
  border: "1px solid #22c55e60",
  background: "#22c55e25",
  color: "#22c55e",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

const restartBtnStyle: React.CSSProperties = {
  background: "#22c55e25",
  borderColor: "#22c55e60",
  color: "#22c55e",
  fontWeight: 600,
};

const successInline: React.CSSProperties = {
  fontSize: 11,
  color: "#22c55e",
  marginTop: 2,
};

const errInline: React.CSSProperties = {
  fontSize: 11,
  color: "var(--danger)",
  marginTop: 2,
};

const hotkeyWarningBox: React.CSSProperties = {
  fontSize: 12,
  color: "#fca5a5",
  background: "rgba(239,68,68,0.12)",
  border: "1px solid rgba(239,68,68,0.35)",
  borderRadius: 8,
  padding: "8px 10px",
  marginBottom: 10,
  lineHeight: 1.5,
};

const smallBtn: React.CSSProperties = {
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

// Toggle switch component
function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      style={{
        width: 40,
        height: 22,
        borderRadius: 11,
        border: "none",
        background: checked ? "var(--accent, #6366f1)" : "var(--border, rgba(255,255,255,0.15))",
        cursor: "pointer",
        position: "relative",
        flexShrink: 0,
        transition: "background 0.2s",
        padding: 0,
      }}
    >
      <span style={{
        position: "absolute",
        top: 3,
        left: checked ? 21 : 3,
        width: 16,
        height: 16,
        borderRadius: 8,
        background: "#fff",
        transition: "left 0.2s",
        boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
      }} />
    </button>
  );
}

const toggleRow: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};

const toggleLabel: React.CSSProperties = { fontSize: 13 };

const toggleDesc: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  marginTop: 2,
};

const tabBar: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  padding: "0 12px 10px",
  borderBottom: "1px solid var(--border)",
  flexShrink: 0,
};

const tabBtn: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "6px 12px",
  borderRadius: 6,
  border: "1px solid transparent",
  background: "transparent",
  color: "var(--text-dim)",
  fontSize: 12.5,
  fontWeight: 500,
  cursor: "pointer",
  transition: "all 0.15s ease",
};

const tabBtnActive: React.CSSProperties = {
  background: "var(--bg-elevated)",
  color: "var(--text)",
  borderColor: "var(--border)",
  boxShadow: "0 1px 3px rgba(0, 0, 0, 0.15)",
  fontWeight: 600,
};
