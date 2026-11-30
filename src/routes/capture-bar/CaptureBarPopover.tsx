import { useEffect, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { listen, emit } from "@tauri-apps/api/event";
import { ipc, type AudioSource, type OutputMode, type CollectorState } from "../../lib/ipc";
import { showError } from "../../lib/notify";
import {
  type OcrLanguageMode,
  getSavedOcrLang,
  saveOcrLang,
  normalizeOcrLang,
} from "../../lib/ocrLanguage";

export default function CaptureBarPopover() {
  const { t } = useTranslation();
  const [output, setOutput] = useState<OutputMode>("editor");
  const [audioSource, setAudioSource] = useState<AudioSource>("off");
  const [showKeystrokes, setShowKeystrokes] = useState(false);
  const [showClicks, setShowClicks] = useState(true);
  const [delaySeconds, setDelaySeconds] = useState<0 | 5 | 10>(0);
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguageMode>(getSavedOcrLang());
  const [collector, setCollector] = useState<CollectorState>({ enabled: false, count: 0, supported: true });
  const userPickedRef = useRef(false);

  const OUTPUTS: { id: OutputMode; label: string }[] = [
    { id: "editor",      label: t("outputs.editor")      },
    { id: "clipboard",   label: t("outputs.clipboard")   },
    { id: "save",        label: t("outputs.save")        },
    { id: "save_copy",   label: t("outputs.save_copy")   },
    { id: "copy_editor", label: t("outputs.copy_editor") },
  ];

  const AUDIO_OPTIONS: { id: AudioSource; label: string }[] = [
    { id: "off",    label: t("captureBar.audioOff")    },
    { id: "mic",    label: t("captureBar.audioMic")    },
    { id: "system", label: t("captureBar.audioSystem") },
    { id: "both",   label: t("captureBar.audioBoth")   },
  ];

  const CAPTURE_DELAYS: { id: 0 | 5 | 10; label: string }[] = [
    { id: 0,  label: t("captureBar.noDelay")  },
    { id: 5,  label: t("captureBar.delay5s")  },
    { id: 10, label: t("captureBar.delay10s") },
  ];

  const OCR_LANGUAGES: { id: OcrLanguageMode; label: string }[] = [
    { id: "auto", label: `🌐 ${t("ocr.langAuto", "Tự động")}` },
    { id: "vi",   label: `🇻🇳 ${t("ocr.langVi", "Tiếng Việt + English")}` },
    { id: "ja",   label: `🇯🇵 ${t("ocr.langJa", "日本語 + English")}` },
    { id: "en",   label: `🇺🇸 ${t("ocr.langEn", "English")}` },
  ];

  const refreshSettings = () => {
    ipc.getSettings().then((s) => {
      if (s?.defaultOutput) setOutput(s.defaultOutput);
      if (s?.recordAudioSource) setAudioSource(s.recordAudioSource);
      if (typeof s?.recordShowKeystrokes === "boolean") setShowKeystrokes(s.recordShowKeystrokes);
      if (typeof s?.recordShowClicks === "boolean") setShowClicks(s.recordShowClicks);
      if (s?.timerSeconds === 0 || s?.timerSeconds === 5 || s?.timerSeconds === 10) {
        setDelaySeconds(s.timerSeconds);
      }
      if (s?.ocrLanguage) {
        setOcrLanguage(normalizeOcrLang(s.ocrLanguage));
      }
    }).catch(() => {});
  };

  useEffect(() => {
    refreshSettings();

    // Sync settings khi settings thay đổi từ các cửa sổ khác
    const unlistenSettings = listen<Record<string, unknown>>("settings-changed", (e) => {
      if (!userPickedRef.current && e.payload?.defaultOutput) {
        setOutput(e.payload.defaultOutput as OutputMode);
      }
      if (e.payload?.recordAudioSource) {
        setAudioSource(e.payload.recordAudioSource as AudioSource);
      }
      if (typeof e.payload?.recordShowKeystrokes === "boolean") {
        setShowKeystrokes(e.payload.recordShowKeystrokes as boolean);
      }
      if (typeof e.payload?.recordShowClicks === "boolean") {
        setShowClicks(e.payload.recordShowClicks as boolean);
      }
      const timer = e.payload?.timerSeconds;
      if (timer === 0 || timer === 5 || timer === 10) {
        setDelaySeconds(timer as 0 | 5 | 10);
      }
      if (e.payload?.ocrLanguage) {
        setOcrLanguage(normalizeOcrLang(e.payload.ocrLanguage as string));
      }
    });

    // Gom ảnh: trạng thái do Rust giữ, cập nhật qua event "collector-changed"
    const refreshCollector = () => ipc.collectorState().then(setCollector).catch(() => {});
    refreshCollector();
    const unlistenCollector = listen<CollectorState>("collector-changed", (e) => {
      if (e.payload) setCollector(e.payload);
    });

    // Re-sync settings mỗi khi popover được focus / mở lại
    const unlistenFocus = listen("tauri://focus", () => {
      refreshSettings();
      refreshCollector();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        ipc.hideCaptureBarPopover().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      unlistenSettings.then((fn) => fn());
      unlistenFocus.then((fn) => fn());
      unlistenCollector.then((fn) => fn());
    };
  }, []);

  const runCollector = (p: Promise<unknown>) =>
    p.catch((e) => showError(e)).finally(() => ipc.collectorState().then(setCollector).catch(() => {}));

  const selectOutput = (o: OutputMode) => {
    userPickedRef.current = true;
    setOutput(o);
    ipc.patchSettings({ defaultOutput: o }).catch(() => {}).finally(() => {
      userPickedRef.current = false;
      ipc.hideCaptureBarPopover().catch(() => {});
    });
  };

  const selectAudioSource = (a: AudioSource) => {
    setAudioSource(a);
    ipc.patchSettings({ recordAudioSource: a }).catch(() => {}).finally(() => {
      ipc.hideCaptureBarPopover().catch(() => {});
    });
  };

  const toggleShowKeystrokes = async () => {
    const next = !showKeystrokes;
    setShowKeystrokes(next);
    if (next) {
      const ok = await ipc.checkAccessibilityPermission().catch(() => true);
      if (!ok) {
        await ipc.requestAccessibilityPermission().catch(() => {});
      }
    }
    ipc.patchSettings({ recordShowKeystrokes: next }).catch(() => {}).finally(() => {
      ipc.hideCaptureBarPopover().catch(() => {});
    });
  };

  const toggleShowClicks = async () => {
    const next = !showClicks;
    setShowClicks(next);
    if (next) {
      const ok = await ipc.checkAccessibilityPermission().catch(() => true);
      if (!ok) {
        await ipc.requestAccessibilityPermission().catch(() => {});
      }
    }
    ipc.patchSettings({ recordShowClicks: next }).catch(() => {}).finally(() => {
      ipc.hideCaptureBarPopover().catch(() => {});
    });
  };

  const selectDelay = (d: 0 | 5 | 10) => {
    setDelaySeconds(d);
    ipc.patchSettings({ timerSeconds: d }).catch(() => {}).finally(() => {
      ipc.hideCaptureBarPopover().catch(() => {});
    });
  };

  const selectOcrLanguage = (mode: OcrLanguageMode) => {
    setOcrLanguage(mode);
    saveOcrLang(mode);
    emit("snapdoc-ocr-lang-changed", { lang: mode }).catch(() => {});
    ipc.hideCaptureBarPopover().catch(() => {});
  };

  return (
    <div style={container}>
      <div style={popoverBox}>
        {/* Section 1: Output ảnh */}
        <div style={popSectionLabel}>{t("captureBar.photoSection")}</div>
        {OUTPUTS.map((o) => (
          <button
            key={o.id}
            style={popItem(output === o.id)}
            onClick={() => selectOutput(o.id)}
            className="popover-btn"
          >
            <span style={{ flex: 1, textAlign: "left" }}>{o.label}</span>
            {output === o.id && <span style={checkMark}>✓</span>}
          </button>
        ))}

        {/* Divider */}
        <div style={popDivider} />

        {/* Section 2: Nguồn audio quay */}
        <div style={popSectionLabel}>{t("captureBar.videoSection")}</div>
        {AUDIO_OPTIONS.map((a) => (
          <button
            key={a.id}
            style={popItem(audioSource === a.id)}
            onClick={() => selectAudioSource(a.id)}
            className="popover-btn"
          >
            <span style={{ flex: 1, textAlign: "left" }}>{a.label}</span>
            {audioSource === a.id && <span style={checkMark}>✓</span>}
          </button>
        ))}
        <button
          style={popItem(showKeystrokes)}
          onClick={toggleShowKeystrokes}
          className="popover-btn"
        >
          <span style={{ flex: 1, textAlign: "left" }}>{t("captureBar.showKeystrokes")}</span>
          {showKeystrokes && <span style={checkMark}>✓</span>}
        </button>
        <button
          style={popItem(showClicks)}
          onClick={toggleShowClicks}
          className="popover-btn"
        >
          <span style={{ flex: 1, textAlign: "left" }}>{t("captureBar.showClicks")}</span>
          {showClicks && <span style={checkMark}>✓</span>}
        </button>

        {/* Divider */}
        <div style={popDivider} />

        {/* Section 3: Hẹn giờ chụp */}
        <div style={popSectionLabel}>{t("captureBar.timerSection")}</div>
        {CAPTURE_DELAYS.map((d) => (
          <button
            key={d.id}
            style={popItem(delaySeconds === d.id)}
            onClick={() => selectDelay(d.id)}
            className="popover-btn"
          >
            <span style={{ flex: 1, textAlign: "left" }}>{d.label}</span>
            {delaySeconds === d.id && <span style={checkMark}>✓</span>}
          </button>
        ))}

        {/* Divider */}
        <div style={popDivider} />

        {/* Section 4: Ngôn ngữ OCR */}
        <div style={popSectionLabel}>{t("captureBar.ocrLanguageSection", "NGÔN NGỮ OCR")}</div>
        {OCR_LANGUAGES.map((l) => (
          <button
            key={l.id}
            style={popItem(ocrLanguage === l.id)}
            onClick={() => selectOcrLanguage(l.id)}
            className="popover-btn"
          >
            <span style={{ flex: 1, textAlign: "left" }}>{l.label}</span>
            {ocrLanguage === l.id && <span style={checkMark}>✓</span>}
          </button>
        ))}

        {/* Divider */}
        <div style={popDivider} />

        {/* Section 5: Gom ảnh — "Sao chép hình ảnh" ở đâu cũng được xếp vào khay */}
        {collector.supported && (
          <>
            <div style={popSectionLabel}>{t("captureBar.collectorSection", "GOM ẢNH")}</div>
            <button
              style={popItem(collector.enabled)}
              onClick={() => runCollector(ipc.collectorSetEnabled(!collector.enabled))}
              className="popover-btn"
              title={t("captureBar.collectorHint", "Chuột phải ảnh › Sao chép hình ảnh")}
            >
              <span style={{ flex: 1, textAlign: "left" }}>
                📥 {collector.enabled ? t("captureBar.collectorOn", "Đang gom ảnh") : t("captureBar.collectorOff", "Bật gom ảnh")}
                {collector.count > 0 && <span style={collectorBadge}>{collector.count}</span>}
              </span>
              {collector.enabled && <span style={checkMark}>✓</span>}
            </button>
            {collector.count > 0 && (
              <>
                <div style={collectorRow}>
                  <button style={collectorBtn(true)} className="popover-btn" onClick={() => runCollector(ipc.collectorCopyAll())}>
                    📋 {t("captureBar.collectorCopyAll", { count: collector.count, defaultValue: "Copy tất cả ({{count}})" })}
                  </button>
                </div>
                <div style={collectorRow}>
                  <button style={collectorBtn(false)} className="popover-btn" onClick={() => runCollector(ipc.collectorSaveAll())}>
                    {t("captureBar.collectorSaveAll", "Lưu tất cả")}
                  </button>
                  <button
                    style={collectorBtn(false)}
                    className="popover-btn"
                    title={t("captureBar.collectorRemoveLastHint", "Bỏ ảnh vừa gom gần nhất khỏi khay")}
                    onClick={() => runCollector(ipc.collectorRemoveLast())}
                  >
                    {t("captureBar.collectorRemoveLast", "Bỏ cuối")}
                  </button>
                  <button style={collectorBtn(false)} className="popover-btn" onClick={() => runCollector(ipc.collectorClear())}>
                    {t("captureBar.collectorClear", "Xoá khay")}
                  </button>
                </div>
              </>
            )}
            <div style={popDivider} />
          </>
        )}

        {/* Mở Editor */}
        <button
          style={{
            ...popItem(false),
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "#67e8f9",
            fontWeight: 500,
          }}
          onClick={() => {
            ipc.hideCaptureBarPopover().catch(() => {});
            ipc.openEditor().catch(() => {});
          }}
          className="popover-btn"
          title="Mở cửa sổ SnapDoc Editor để chỉnh sửa ảnh"
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>🎨</span>
            <span>Mở Editor</span>
          </span>
        </button>

        {/* Mở video… — chọn file video từ máy để cắt/chỉnh sửa trong Editor (cũng kéo-thả được) */}
        <button
          style={{
            ...popItem(false),
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "#fda4af",
            fontWeight: 500,
          }}
          onClick={() => {
            ipc.hideCaptureBarPopover().catch(() => {});
            ipc.pickAndOpenVideo().catch((e) => showError(e));
          }}
          className="popover-btn"
          title={t("intake.openVideoTooltip", "Chọn một file video trên máy để cắt, chỉnh tốc độ, tạo phụ đề… (cũng có thể kéo-thả file vào thanh)")}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>🎞️</span>
            <span>{t("intake.openVideo", "Mở video…")}</span>
          </span>
        </button>

        {/* Hướng dẫn sử dụng — mở nhanh trang HTML (sửa được) bằng trình duyệt */}
        <button
          style={{
            ...popItem(false),
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "#86efac",
            fontWeight: 500,
          }}
          onClick={() => {
            ipc.hideCaptureBarPopover().catch(() => {});
            ipc.openGuide().catch(() => {});
          }}
          className="popover-btn"
          title={t("captureBar.guideTooltip", "Mở hướng dẫn sử dụng đầy đủ (có thể tự sửa/thêm/xoá nội dung)")}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>📖</span>
            <span>{t("captureBar.guide", "Hướng dẫn sử dụng")}</span>
          </span>
        </button>

        {/* Section 4: Bảng phím tắt nhanh */}
        <button
          style={{
            ...popItem(false),
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "#93c5fd",
            fontWeight: 500,
          }}
          onClick={() => {
            ipc.hideCaptureBarPopover().catch(() => {});
            ipc.openSettings("shortcuts").catch(() => {});
          }}
          className="popover-btn"
          title="Xem bảng phím tắt hoặc tuỳ chỉnh phím nhanh (Ctrl+K)"
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span>⌨️</span>
            <span>Bảng phím tắt</span>
          </span>
          <kbd style={{
            fontSize: 10,
            padding: "1px 6px",
            borderRadius: 4,
            background: "rgba(255, 255, 255, 0.12)",
            border: "1px solid rgba(255, 255, 255, 0.2)",
            color: "#ffffff",
            fontWeight: 600,
          }}>
            Ctrl+K
          </kbd>
        </button>
      </div>
    </div>
  );
}

/* ── Styles ── */

const container: React.CSSProperties = {
  width: "100%",
  height: "100%",
  padding: "6px",
  boxSizing: "border-box",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-end",
};

const popoverBox: React.CSSProperties = {
  background: "rgba(30, 30, 36, 0.98)",
  border: "1px solid rgba(255, 255, 255, 0.12)",
  borderRadius: 10,
  padding: "6px 4px",
  display: "flex",
  flexDirection: "column",
  gap: 1,
  boxShadow: "0 10px 30px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08)",
  backdropFilter: "blur(20px)",
  WebkitBackdropFilter: "blur(20px)",
  whiteSpace: "nowrap",
  // Màn hình thấp: cửa sổ menu bị giới hạn chiều cao → cuộn thay vì bị cắt mất phần trên.
  maxHeight: "100%",
  overflowY: "auto",
  boxSizing: "border-box",
};

const popSectionLabel: React.CSSProperties = {
  padding: "4px 10px 2px",
  fontSize: 10,
  fontWeight: 600,
  color: "rgba(255, 255, 255, 0.4)",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

const popItem = (active: boolean): React.CSSProperties => ({
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "5px 10px",
  borderRadius: 6,
  fontSize: 12,
  color: active ? "#ffffff" : "var(--text)",
  background: active ? "rgba(255, 255, 255, 0.1)" : "transparent",
  fontWeight: active ? 500 : 400,
  width: "100%",
  boxSizing: "border-box",
  cursor: "pointer",
  transition: "background 0.1s ease, color 0.1s ease",
});

const checkMark: React.CSSProperties = {
  opacity: 0.9,
  fontSize: 12,
  fontWeight: "bold",
  color: "var(--accent, #3b82f6)",
};

const collectorBadge: React.CSSProperties = {
  marginLeft: 6,
  padding: "0 6px",
  borderRadius: 8,
  fontSize: 10,
  fontWeight: 600,
  background: "var(--accent, #3b82f6)",
  color: "#fff",
};

const collectorRow: React.CSSProperties = {
  display: "flex",
  gap: 4,
  padding: "1px 4px",
};

const collectorBtn = (primary: boolean): React.CSSProperties => ({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  padding: "4px 3px",
  borderRadius: 6,
  fontSize: 11,
  border: primary ? "1px solid var(--accent, #3b82f6)" : "1px solid rgba(255, 255, 255, 0.12)",
  background: primary ? "rgba(59, 130, 246, 0.18)" : "transparent",
  color: "var(--text)",
  cursor: "pointer",
  whiteSpace: "nowrap",
});

const popDivider: React.CSSProperties = {
  height: 1,
  background: "rgba(255, 255, 255, 0.08)",
  margin: "3px 4px",
};
