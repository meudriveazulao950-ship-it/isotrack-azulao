# IsoTrack Field — UTE Azulão 950 MW
## Guia Completo de Publicação, Banco de Dados em Tempo Real (Firebase) e Instalação no Celular

Este pacote contém o aplicativo web completo (**PWA Offline-First**) já carregado com os **1.586 itens reais** da UTE Azulão 950 MW (**1.559 linhas de tubulação** + **27 equipamentos mecânicos** = **10.974,25 m²**).

---

### PASSO 1 — Criar o Banco de Dados Gratuito no Firebase (2 minutos)
Para que o celular do encarregado em campo, do supervisor, do coordenador, do planejamento, do engenheiro e da gerência compartilhem os mesmos dados em tempo real:

1. Acesse [https://console.firebase.google.com/](https://console.firebase.google.com/) com uma conta Google.
2. Clique em **"Criar um projeto"** (ex.: `isotrack-ute-azulao`) e conclua.
3. No menu esquerdo, clique em **Criação -> Firestore Database -> Criar banco de dados**.
4. Escolha a região **southamerica-east1 (São Paulo)** e inicie em **Modo de teste** (ou configure regras de leitura/escrita para a coleção `isotrack_ute_azulao_items`).
5. No menu superior esquerdo (ícone de engrenagem ao lado de *Visão geral do projeto*), clique em **Configurações do projeto**.
6. Role até **"Seus aplicativos"**, clique no ícone Web **`</>`**, dê o nome `IsoTrack Field` e copie o objeto `firebaseConfig`.
7. Abra o arquivo `src/firebaseConfig.js` deste pacote e cole as suas chaves no lugar de `COLE_SUA_API_KEY_AQUI`.

---

### PASSO 2 — Publicar Gratuitamente na Internet e Gerar o Link do WhatsApp (2 minutos)
1. Crie uma conta gratuita em [https://vercel.com](https://vercel.com) ou [https://app.netlify.com](https://app.netlify.com).
2. Suba esta pasta (`isotrack-pwa`) — pelo GitHub ou arrastando a pasta no Netlify Drop / Vercel CLI (`npx vercel --prod`).
3. Em poucos segundos, você receberá um link HTTPS definitivo (exemplo: `https://isotrack-azulao.vercel.app`).
4. Copie esse link e envie no grupo de WhatsApp da equipe de isolamento térmico.

---

### PASSO 3 — Como cada pessoa instala no Celular e no Computador
* **No Android (Chrome):** Abrir o link no Chrome -> tocar nos 3 pontinhos (`⋮`) -> **"Adicionar à tela inicial"** / **"Instalar aplicativo"**.
* **No iPhone / iPad (Safari):** Abrir o link no Safari -> tocar em **Compartilhar** -> **"Adicionar à Tela de Início"**.
* **No Computador (Chrome/Edge):** Abrir o link no navegador -> clicar no ícone de **Instalar** na barra de endereços (ou usar direto na aba do navegador para exportar relatórios CSV e montar a Programação Semanal).

---

### REGRA DE OURO PARA USO OFFLINE EM CAMPO
1. **Pela manhã (na área com Wi-Fi ou 4G):** O encarregado abre o app pelo ícone na tela inicial para sincronizar a programação da semana.
2. **Na área industrial (sem internet):** Pode fechar ou minimizar o app normalmente; o *Service Worker* (`sw.js`) e o cache local (`IndexedDB` + `localStorage`) mantêm todo o sistema funcionando offline e guardam cada confirmação com horário exato.
3. **Ao retornar para área com sinal:** Assim que abrir o app onde houver internet, toda a fila pendente é enviada automaticamente para o banco central.
