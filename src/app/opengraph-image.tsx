import { ImageResponse } from "next/og";

export const alt =
  "Sniker Bot Checker — deteta bots e analisa a audiência de qualquer canal Twitch";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background:
            "linear-gradient(135deg, #06060d 0%, #0d0d1a 55%, #1a0b33 100%)",
          position: "relative",
        }}
      >
        {/* Glow */}
        <div
          style={{
            position: "absolute",
            top: -180,
            left: 300,
            width: 600,
            height: 600,
            borderRadius: 999,
            background: "rgba(145,71,255,0.28)",
            filter: "blur(120px)",
          }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 28,
            marginBottom: 36,
          }}
        >
          {/* Logo mark */}
          <div
            style={{
              width: 96,
              height: 96,
              borderRadius: 24,
              background: "linear-gradient(135deg, #9147ff, #6d5dfc)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 20px 60px rgba(145,71,255,0.5)",
            }}
          >
            <svg width="52" height="52" viewBox="0 0 24 24" fill="#ffffff">
              <path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z" />
            </svg>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div
              style={{
                fontSize: 64,
                fontWeight: 700,
                color: "#ffffff",
                letterSpacing: -1,
              }}
            >
              Sniker Bot Checker
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                marginTop: 10,
              }}
            >
              <div
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: "#34d399",
                }}
              />
              <div style={{ fontSize: 26, color: "#a8a8c0" }}>
                twitch viewer analytics
              </div>
            </div>
          </div>
        </div>

        <div
          style={{
            fontSize: 30,
            color: "#e8e8f2",
            textAlign: "center",
            maxWidth: 820,
            lineHeight: 1.4,
          }}
        >
          Quantos viewers do teu chat são realmente bots? Descobre em segundos.
        </div>

        <div style={{ display: "flex", gap: 14, marginTop: 40 }}>
          {[
            { label: "Deteção de bots", color: "#ef4444" },
            { label: "Overlap de chat", color: "#38bdf8" },
            { label: "Histórico", color: "#34d399" },
          ].map((chip) => (
            <div
              key={chip.label}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "12px 22px",
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.14)",
                background: "rgba(255,255,255,0.05)",
              }}
            >
              <div
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 999,
                  background: chip.color,
                }}
              />
              <div style={{ fontSize: 22, color: "#d4d4e8" }}>{chip.label}</div>
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size },
  );
}
