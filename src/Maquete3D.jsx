import { useEffect, useRef, useState } from "react";

const MODEL_URN =
  "dXJuOmFkc2sub2JqZWN0czpvcy5vYmplY3Q6dXRlX2F6dWxhb18zZF9idGlqcTNodC8zRF9TVEhfX19wYXN0YXNfTWFycXVpbmhvc18yMDI2Lm53ZA";

export default function Maquete3D() {
  const viewerContainerRef = useRef(null);
  const viewerRef = useRef(null);
  const [status, setStatus] = useState("Carregando visualizador 3D...");
  const [buscaTag, setBuscaTag] = useState("");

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
    if (!viewer || !buscaTag.trim()) return;
    viewer.search(buscaTag.trim(), (dbIds) => {
      if (dbIds.length === 0) {
        alert(`TAG "${buscaTag}" não encontrada na maquete.`);
        return;
      }
      viewer.select(dbIds);
      viewer.fitToView(dbIds);
    });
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
          style={{
            padding: "8px 16px",
            background: "#2563eb",
            color: "#fff",
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            fontWeight: "bold",
          }}
        >
          Localizar 3D
        </button>
      </div>

      {status && (
        <div
          style={{
            padding: "12px",
            textAlign: "center",
            background: "#fef3c7",
            color: "#92400e",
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
