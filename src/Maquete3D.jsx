import { useEffect, useRef, useState } from "react";

const MODEL_URN =
  "dXJuOmFkc2sub2JqZWN0czpvcy5vYmplY3Q6dXRlX2F6dWxhb18zZF9idGlqcTNodC8zRF9TVEhfX19wYXN0YXNfTWFycXVpbmhvc18yMDI2Lm53ZA";

export default function Maquete3D({ linhas = [] }) {
  const viewerContainerRef = useRef(null);
  const viewerRef = useRef(null);
  const [status, setStatus] = useState("Carregando visualizador 3D...");
  const [buscaTag, setBuscaTag] = useState("");
  const [buscando, setBuscando] = useState(false);

  useEffect(() => {
    const loadScript = (src) =>
      new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) return resolve();
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });

    const loadCSS = (href) => {
      if (document.querySelector(`link[href="${href}"]`)) return;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    };

    const initViewer = async () => {
      try {
        loadCSS(
          "https://developer.api.autodesk.com/modelderivative/v2/viewers/7.*/style.min.css"
        );
        await loadScript(
          "https://developer.api.autodesk.com/modelderivative/v2/viewers/7.*/viewer3D.min.js"
        );

        const options = {
          env: "AutodeskProduction2",
          api: "streamingV2",
          getAccessToken: async (onTokenReady) => {
            try {
              const resp = await fetch("/api/aps-token");
              if (!resp.ok) {
                setStatus(`Erro na rota /api/aps-token (HTTP ${resp.status}).`);
                return;
              }
              const data = await resp.json();
              if (!data.access_token) {
                setStatus("Token da Autodesk não retornado pela Vercel.");
                return;
              }
              onTokenReady(data.access_token, data.expires_in);
            } catch (e) {
              setStatus("Falha de conexão ao buscar token (/api/aps-token).");
            }
          },
        };

        window.Autodesk.Viewing.Initializer(options, () => {
          const viewer = new window.Autodesk.Viewing.GuiViewer3D(
            viewerContainerRef.current
          );
          viewer.start();
          // Deixa a renderização mais leve (desliga sombras e suavização pesada)
          viewer.setQualityLevel(false, false);
          viewer.setGroundShadow(false);
          viewer.setGroundReflection(false);
          viewerRef.current = viewer;

          const documentId = `urn:${MODEL_URN}`;
          window.Autodesk.Viewing.Document.load(
            documentId,
            (doc) => {
              const defaultModel = doc.getRoot().getDefaultGeometry();
              viewer.loadDocumentNode(doc, defaultModel).then(() => {
                setStatus("");
              });
            },
            (errCode, errMsg) => {
              setStatus(
                `Erro ao carregar modelo (código ${errCode}): ${errMsg || "Verifique se a conversão terminou."}`
              );
            }
          );
        });
      } catch (err) {
        setStatus("Erro ao iniciar o visualizador Autodesk.");
        console.error(err);
      }
    };

    initViewer();

    return () => {
      if (viewerRef.current) {
        viewerRef.current.finish();
        viewerRef.current = null;
      }
    };
  }, []);

  const buscarNoModelo = () => {
    const viewer = viewerRef.current;
    const tagLimpa = buscaTag.trim();
    if (!viewer || !tagLimpa) return;

    setBuscando(true);
    setStatus(`Buscando "${tagLimpa}" na maquete... aguarde.`);

    viewer.search(
      tagLimpa,
      (dbIds) => {
        setBuscando(false);
        if (!dbIds || dbIds.length === 0) {
          setStatus(`TAG "${tagLimpa}" não encontrada na maquete.`);
          return;
        }

        // Procura o status da linha no Firebase para pintar só ela
        viewer.clearThemingColors();
        const encontrada = linhas.find(
          (l) => l.tag && l.tag.toLowerCase().includes(tagLimpa.toLowerCase())
        );
        const st = (encontrada?.status || "").toLowerCase();

        if (window.THREE) {
          let cor = new window.THREE.Vector4(0.58, 0.64, 0.72, 0.9); // Cinza (Pendente)
          if (st.includes("100") || st.includes("conclu")) {
            cor = new window.THREE.Vector4(0.13, 0.77, 0.37, 0.95); // Verde
          } else if (st.includes("andamento") || st.includes("parcial")) {
            cor = new window.THREE.Vector4(0.98, 0.57, 0.24, 0.95); // Laranja
          }
          dbIds.forEach((id) => viewer.setThemingColor(id, cor));
        }

        viewer.isolate(dbIds);
        viewer.fitToView(dbIds);
        setStatus(`Encontrada: ${tagLimpa} (${dbIds.length} peça(s)).`);
      },
      () => {
        setBuscando(false);
        setStatus("Erro ao pesquisar no modelo 3D.");
      },
      ["name", "TAG", "Tag"]
    );
  };

  const mostrarTudo = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.isolate([]);
    viewer.clearThemingColors();
    setStatus("");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "80vh" }}>
      <div
        style={{
          display: "flex",
          gap: "8px",
          padding: "8px",
          background: "#1e293b",
          alignItems: "center",
        }}
      >
        <input
          type="text"
          value={buscaTag}
          onChange={(e) => setBuscaTag(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && buscarNoModelo()}
          placeholder="Buscar TAG da tubulação (ex: 20LBC40BR001)"
          style={{
            flex: 1,
            padding: "8px 12px",
            borderRadius: "6px",
            border: "none",
            backgroundColor: "#ffffff",
            color: "#0f172a",
            fontWeight: "600",
          }}
        />
        <button
          onClick={buscarNoModelo}
          disabled={buscando}
          style={{
            padding: "8px 16px",
            background: buscando ? "#64748b" : "#2563eb",
            color: "#fff",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            fontWeight: "bold",
          }}
        >
          {buscando ? "Buscando..." : "Localizar 3D"}
        </button>
        <button
          onClick={mostrarTudo}
          style={{
            padding: "8px 12px",
            background: "#334155",
            color: "#fff",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            fontSize: "12px",
          }}
        >
          Mostrar Tudo
        </button>
      </div>

      {/* Legenda rápida de cores */}
      <div
        style={{
          display: "flex",
          gap: "12px",
          padding: "6px 12px",
          background: "#0f172a",
          color: "#e2e8f0",
          fontSize: "12px",
        }}
      >
        <span>🟢 Concluído (100%)</span>
        <span>🟠 Em Andamento</span>
        <span>⚪ Pendente</span>
      </div>

      {status && (
        <div
          style={{
            padding: "10px",
            textAlign: "center",
            background: "#fef3c7",
            color: "#92400e",
            fontWeight: "600",
          }}
        >
          {status}
        </div>
      )}

      <div
        ref={viewerContainerRef}
        style={{ flex: 1, position: "relative", minHeight: "400px" }}
      />
    </div>
  );
}
