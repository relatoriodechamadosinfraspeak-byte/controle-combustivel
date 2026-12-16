/* ===================== CONTROLE DE COMBUSTÍVEL ===================== */
const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = (v) => (v == null || isNaN(v) ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const num = (v, d = 0) => (v == null || isNaN(v) ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const dataBR = (d) => (d ? d.split("-").reverse().join("/") : "—");
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const PAPEIS = { adm: "ADM", lancador: "Lançador", visualizacao: "Visualização" };
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

if (window.Chart) { Chart.defaults.locale = "pt-BR"; Chart.defaults.font.size = 13; }
const respDe = (v) => (v?.condutor_id ? S.condutores.find((c) => c.id === v.condutor_id) : null);
const CORES = ["#1E5AA8", "#F26B21", "#7DC243", "#7B4FD6", "#E8457C", "#15A6B8", "#F5B700", "#2E9D6B", "#C0392B", "#5D6D7E", "#FF8A5C", "#3FA9F5", "#9B59B6", "#16A085", "#D35400", "#8E44AD", "#27AE60", "#E67E22"];
const quemUsou = (d) => d.condutor || (d.setor ? "🏢 " + d.setor : "Sem condutor");
const S = { perfil: null, veiculos: [], condutores: [], combustiveis: [], dados: [], ano: null, arquivo: null, leitura: null, graf: {} };

function toast(msg, ms = 3000) {
  const t = $("#aviso-flutuante"); t.textContent = msg; t.classList.remove("oculto");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("oculto"), ms);
}
$$(".olho").forEach((b) => b.addEventListener("click", () => {
  const i = document.getElementById(b.dataset.alvo); i.type = i.type === "password" ? "text" : "password";
}));
$$("[data-fechar]").forEach((b) => b.addEventListener("click", () => $("#" + b.dataset.fechar).classList.add("oculto")));

/* ===================== LOGIN ===================== */
$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#login-msg"); msg.textContent = "";
  const usuario = $("#login-usuario").value.trim().toLowerCase();
  const { data: email } = await sb.rpc("comb_email_do_usuario", { p_usuario: usuario });
  if (!email) { msg.textContent = "Usuário não encontrado ou inativo."; return; }
  const { error } = await sb.auth.signInWithPassword({ email, password: $("#login-senha").value });
  if (error) { msg.textContent = "Senha incorreta."; return; }
  iniciar();
});
$("#btn-sair").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });

$("#form-senha").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("#nova-senha").value, b = $("#nova-senha2").value, msg = $("#senha-msg");
  if (a !== b) { msg.textContent = "As senhas não são iguais."; return; }
  if (a === "123456") { msg.textContent = "Escolha uma senha diferente da provisória."; return; }
  const { error } = await sb.auth.updateUser({ password: a });
  if (error) { msg.textContent = error.message; return; }
  await sb.rpc("comb_senha_trocada");
  $("#modal-senha").classList.add("oculto"); toast("Senha alterada!");
});

async function iniciar() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return;
  const { data: perfil } = await sb.from("comb_perfis").select("*").eq("id", user.id).single();
  if (!perfil || !perfil.ativo) { await sb.auth.signOut(); $("#login-msg").textContent = "Usuário sem acesso."; return; }
  S.perfil = perfil;
  $("#tela-login").classList.add("oculto"); $("#app").classList.remove("oculto");
  $("#quem-nome").textContent = perfil.nome; $("#quem-papel").textContent = PAPEIS[perfil.papel];
  if (perfil.papel !== "adm") $$(".so-adm").forEach((x) => x.remove());
  if (perfil.papel === "visualizacao") $$(".so-lanca").forEach((x) => x.remove());
  if (perfil.trocar_senha) $("#modal-senha").classList.remove("oculto");
  if (perfil.papel === "adm") { const { data: nu } = await sb.rpc("comb_nomes_usuarios"); S.nomesUsu = Object.fromEntries((nu || []).map((u) => [u.id, u.nome])); }
  await carregarCadastros();
  montarFiltros();
  await carregarDados();
  abrirAba(perfil.papel === "visualizacao" ? "dash" : "lancar");
}

/* ===================== DADOS ===================== */
async function carregarCadastros() {
  const [v, c, k] = await Promise.all([
    sb.from("comb_veiculos").select("*").order("tipo").order("placa"),
    sb.from("comb_condutores").select("*").order("nome"),
    sb.from("comb_combustiveis").select("*").order("id"),
  ]);
  S.veiculos = v.data || []; S.condutores = c.data || []; S.combustiveis = k.data || [];
  const { data: h } = await sb.from("comb_veiculo_responsaveis").select("*").order("inicio").order("id");
  S.hist = h || [];
}
// responsável do veículo NA DATA do abastecimento (usa o histórico de trocas e retornos)
function respNaData(veic, data) {
  if (!veic) return null;
  const hs = (S.hist || []).filter((h) => h.veiculo_id === veic.id);
  if (!hs.length || !data) return respDe(veic);
  const vale = hs.filter((h) => h.inicio <= data && (!h.fim || data < h.fim));
  const h = vale.length ? vale[vale.length - 1] : hs[0]; // antes do 1º registro: 1º responsável conhecido
  return S.condutores.find((c) => c.id === h.condutor_id) || null;
}
const histAtual = (veicId) => { const hs = (S.hist || []).filter((h) => h.veiculo_id === veicId && !h.fim); return hs[hs.length - 1] || null; };
const histAnterior = (veicId) => { const hs = (S.hist || []).filter((h) => h.veiculo_id === veicId); return hs.length > 1 ? hs[hs.length - 2] : null; };
const nomeCond = (id) => S.condutores.find((c) => c.id === id)?.nome || "sem responsável";
const ORDEM_TIPO = (t) => ({ Motocicleta: 1, Pickup: 2 }[t] || 3);
const ICONE_TIPO = (t) => (t === "Motocicleta" ? "🏍️" : t === "Pickup" ? "🛻" : "🚗");
const TIPOS_TROCA = { inicial: "📋 Cadastro inicial", troca: "🔁 Troca definitiva", temporaria: "⏳ Troca temporária", retorno: "🔙 Retorno" };
async function buscarTudo(q) { // passa do limite de 1000 linhas por consulta
  const out = []; const passo = 1000;
  for (let i = 0; ; i += passo) {
    const { data, error } = await q().range(i, i + passo - 1);
    if (error) { toast("Erro ao carregar: " + error.message); break; }
    out.push(...data); if (data.length < passo) break;
  }
  return out;
}
async function carregarDados() {
  const ano = S.ano || new Date().getFullYear();
  S.dados = await buscarTudo(() => sb.from("comb_v_abastecimentos").select("*")
    .gte("data", `${ano}-01-01`).lte("data", `${ano}-12-31`).order("data", { ascending: false }).order("criado_em", { ascending: false }));
  cascataLista(); cascataDash();
  atualizarTudo();
}
function atualizarTudo() { renderLista(); renderDash(); renderAlertas(); if (S.perfil.papel === "adm") { renderCadastros(); renderUsuarios(); } }

/* ===================== ABAS ===================== */
$$("#menu button").forEach((b) => b.addEventListener("click", () => abrirAba(b.dataset.aba)));
function abrirAba(nome) {
  $$(".aba").forEach((a) => a.classList.add("oculto"));
  $("#aba-" + nome)?.classList.remove("oculto");
  $$("#menu button").forEach((b) => b.classList.toggle("ativo", b.dataset.aba === nome));
  if (nome === "dash") renderDash();
}

/* ===================== FILTROS ===================== */
function opcoes(sel, lista, todos = "Todos") {
  sel.innerHTML = (todos ? `<option value="">${todos}</option>` : "") + lista.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
}
function montarFiltros() {
  const anoAtual = new Date().getFullYear(); S.ano = anoAtual;
  const anos = []; for (let a = anoAtual; a >= 2026; a--) anos.push([a, a]);
  ["#f-ano", "#d-ano"].forEach((s) => opcoes($(s), anos, null));
  ["#f-ano", "#d-ano"].forEach((s) => $(s).addEventListener("change", async (e) => {
    S.ano = +e.target.value; $("#f-ano").value = S.ano; $("#d-ano").value = S.ano; await carregarDados();
  }));
  ["#f-mes", "#f-veic", "#f-cond", "#f-comb"].forEach((s) => $(s).addEventListener("change", () => { cascataLista(); renderLista(); }));
  $("#f-agrupar").addEventListener("change", renderLista);
  ["#d-mes", "#d-tipo", "#d-veic", "#d-cond"].forEach((s) => $(s).addEventListener("change", () => { cascataDash(); renderDash(); }));
  $("#f-limpar").addEventListener("click", () => { ["#f-mes", "#f-veic", "#f-cond", "#f-comb"].forEach((s) => ($(s).value = "")); cascataLista(); renderLista(); });
  $("#d-limpar").addEventListener("click", () => { ["#d-mes", "#d-tipo", "#d-veic", "#d-cond"].forEach((s) => ($(s).value = "")); cascataDash(); renderDash(); });
  cascataLista(); cascataDash();
}

/* ---------- FILTROS INTELIGENTES ----------
   Cada lista mostra só o que existe com os outros filtros escolhidos, com a quantidade de abastecimentos.
   Ex.: escolheu o veículo → Condutor mostra só quem usou/está com ele; escolheu o condutor → Veículo mostra só os que ele usou. */
const CAMPOS = {
  mes:  { chave: (d) => d.mes, todas: () => MESES.map((_, i) => i + 1), rotulo: (v) => MESES[v - 1], meses: true },
  tipo: { chave: (d) => d.tipo, todas: () => [...new Set(S.veiculos.map((v) => v.tipo))].sort((a, b) => ORDEM_TIPO(a) - ORDEM_TIPO(b)), rotulo: (v) => `${ICONE_TIPO(v)} ${v}` },
  veic: { chave: (d) => d.veiculo_id, todas: () => [...S.veiculos].sort((a, b) => ORDEM_TIPO(a.tipo) - ORDEM_TIPO(b.tipo) || a.placa.localeCompare(b.placa)).map((v) => v.id),
          rotulo: (id) => { const v = S.veiculos.find((x) => x.id == id); return v ? `${ICONE_TIPO(v.tipo)} ${v.placa}${respDe(v) ? " · " + respDe(v).nome : ""}` : id; } },
  cond: { chave: (d) => d.condutor_id, todas: () => S.condutores.map((c) => c.id), rotulo: (id) => S.condutores.find((c) => c.id == id)?.nome || id },
  comb: { chave: (d) => d.combustivel, todas: () => S.combustiveis.map((c) => c.nome), rotulo: (v) => v },
};
function cascata(mapa) { // mapa: { campo: elementoSelect }
  const nomes = Object.keys(mapa);
  const atual = Object.fromEntries(nomes.map((n) => [n, mapa[n].value]));
  const vId = +atual.veic || null, v = vId ? S.veiculos.find((x) => x.id === vId) : null;
  nomes.forEach((n) => {
    const cfg = CAMPOS[n], sel = mapa[n];
    const sub = S.dados.filter((d) => nomes.every((o) => o === n || !atual[o] || String(CAMPOS[o].chave(d)) === atual[o]));
    const cont = new Map(); sub.forEach((d) => { const k = String(cfg.chave(d)); cont.set(k, (cont.get(k) || 0) + 1); });
    // condutores que já foram responsáveis pelo veículo escolhido aparecem mesmo sem abastecimento
    const extras = new Set();
    if (n === "cond" && v) {
      (S.hist || []).filter((h) => h.veiculo_id === vId && h.condutor_id).forEach((h) => extras.add(String(h.condutor_id)));
      if (v.condutor_id) extras.add(String(v.condutor_id));
    }
    let html = `<option value="">Todos (${sub.length})</option>`;
    cfg.todas().forEach((val) => {
      const k = String(val), q = cont.get(k) || 0, escolhido = atual[n] === k;
      if (!q && !escolhido && !extras.has(k) && !cfg.meses) return;           // esconde o que não existe
      let txt = `${cfg.rotulo(val)} (${q})`;
      if (n === "cond" && v && +k === v.condutor_id) txt += " ⭐ responsável atual";
      else if (n === "cond" && extras.has(k) && !q) txt += " · já foi responsável";
      html += `<option value="${esc(k)}" ${!q && !escolhido && cfg.meses ? "disabled" : ""}>${esc(txt)}</option>`;
    });
    sel.innerHTML = html;
    sel.value = atual[n];
    sel.classList.toggle("filtro-ativo", !!atual[n]);
  });
}
const cascataLista = () => cascata({ mes: $("#f-mes"), veic: $("#f-veic"), cond: $("#f-cond"), comb: $("#f-comb") });
const cascataDash = () => cascata({ mes: $("#d-mes"), tipo: $("#d-tipo"), veic: $("#d-veic"), cond: $("#d-cond") });
function filtrados() {

  const m = $("#f-mes").value, v = $("#f-veic").value, c = $("#f-cond").value, k = $("#f-comb").value;
  return S.dados.filter((d) => (!m || d.mes == m) && (!v || d.veiculo_id == v) && (!c || d.condutor_id == c) && (!k || d.combustivel === k));
}

/* ===================== LANÇAR ===================== */
$("#arquivo").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) lerArquivo(f); e.target.value = ""; });
$("#btn-trocar-arq").addEventListener("click", () => $("#arquivo").click());
$("#btn-manual").addEventListener("click", () => { S.arquivo = null; S.leitura = null; abrirRevisao({}, true); });
$("#btn-cancelar").addEventListener("click", voltarEnvio);

function voltarEnvio() {
  S.arquivo = null; S.leitura = null; S.editando = null;
  $("#passo-revisao").classList.add("oculto"); $("#passo-envio").classList.remove("oculto");
  $("#envio-msg").textContent = ""; $("#salvar-msg").textContent = "";
}

// reduz a foto para ~1600px (mais rápido para enviar e para guardar)
function comprimirImagem(file) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => { URL.revokeObjectURL(url); b ? res(b) : rej(new Error("Falha ao converter a imagem")); }, "image/jpeg", 0.85);
    };
    img.onerror = () => rej(new Error("Não consegui abrir essa imagem (se for HEIC do iPhone, envie como JPG)."));
    img.src = url;
  });
}
const paraBase64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.readAsDataURL(blob); });

async function lerArquivo(file) {
  const msg = $("#envio-msg"); msg.textContent = "";
  try {
    const ehPdf = file.type === "application/pdf";
    if (file.size > 10 * 1024 * 1024) throw new Error("Arquivo maior que 10 MB.");
    const blob = ehPdf ? file : await comprimirImagem(file);
    S.arquivo = { blob, tipo: ehPdf ? "application/pdf" : "image/jpeg", ext: ehPdf ? "pdf" : "jpg" };
    $("#passo-revisao").classList.contains("oculto") || $("#passo-revisao").classList.add("oculto");
    $("#passo-envio").classList.remove("oculto");
    $("#lendo").classList.remove("oculto");
    const { data, error } = await sb.functions.invoke("ler-comprovante", { body: { arquivo: await paraBase64(blob), tipo: S.arquivo.tipo } });
    $("#lendo").classList.add("oculto");
    let lido = data;
    if (error || data?.erro) {
      let txt = data?.erro;
      try { txt = txt || (await error.context.json()).erro; } catch { /* sem detalhe */ }
      toast((txt || "Não foi possível ler automaticamente.") + " Preencha os campos manualmente.", 6000);
      lido = {};
    }
    S.leitura = lido;
    abrirRevisao(lido, false);
  } catch (e) {
    $("#lendo").classList.add("oculto"); msg.textContent = e.message;
  }
}

function mostrarComprovante(alvo, blobOuUrl, tipo) {
  if (!blobOuUrl) { alvo.innerHTML = `<div class="vazio">Sem comprovante</div>`; return; }
  const url = typeof blobOuUrl === "string" ? blobOuUrl : URL.createObjectURL(blobOuUrl);
  alvo.innerHTML = tipo === "application/pdf" || /\.pdf($|\?)/i.test(url)
    ? `<iframe src="${url}"></iframe>` : `<a href="${url}" target="_blank" title="Abrir em tamanho real"><img src="${url}" alt="Comprovante"></a>`;
}

function preencherSelects(form) {
  const vs = S.veiculos.filter((v) => v.ativo || v.id == form.veiculo_id.value);
  form.veiculo_id.innerHTML = `<option value="">— selecione —</option>` +
    vs.map((v) => `<option value="${v.id}">${esc(v.placa)} – ${esc(v.tipo)}${v.setor ? " – " + esc(v.setor) : ""}</option>`).join("");
  form.condutor_id.innerHTML = `<option value="">(sem condutor)</option>` +
    S.condutores.filter((c) => c.ativo).map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join("");
  form.combustivel.innerHTML = S.combustiveis.map((c) => `<option>${esc(c.nome)}</option>`).join("");
}

// lido = resposta da leitura automática; manual = sem leitura
function abrirRevisao(lido, manual, registro = null) {
  const f = $("#form-abast");
  f.reset(); preencherSelects(f);
  $$("label[data-campo]", f).forEach((l) => { l.classList.remove("lido", "conferir"); $("i", l).innerHTML = ""; const d = $(".dica", l); if (d) d.textContent = ""; });
  $("#titulo-revisao").textContent = registro ? "Editar abastecimento" : manual ? "Lançamento manual" : "Confira o que foi identificado";
  mostrarComprovante($("#comp-preview"), registro?._url || S.arquivo?.blob, registro ? null : S.arquivo?.tipo);
  $("#btn-trocar-arq").classList.toggle("oculto", !!registro);

  const duv = new Set((lido.duvidas || []).map((x) => String(x).toLowerCase()));
  const marcar = (campo, ok) => {
    if (manual || registro) return;
    const l = $(`label[data-campo="${campo}"]`, f);
    const conf = !ok || duv.has(campo);
    l.classList.add(conf ? "conferir" : "lido");
    $("i", l).innerHTML = conf ? `<span class="tag tag-conf">conferir</span>` : `<span class="tag tag-ok">lido</span>`;
  };
  const r = registro || {};
  f.data.value = r.data || lido.data || (manual ? hojeISO() : "");
  marcar("data", !!lido.data);

  // veículo
  const veic = r.veiculo_id ? S.veiculos.find((v) => v.id == r.veiculo_id) : S.veiculos.find((v) => v.placa === lido.placa);
  f.veiculo_id.value = veic ? veic.id : "";
  marcar("placa", !!veic && lido.placa_cadastrada !== false);
  if (!registro && !manual) {
    const dica = $(`label[data-campo="placa"] .dica`, f);
    if (lido.placa_lida && !veic) dica.textContent = `Placa lida: ${lido.placa_lida} — não encontrada no cadastro, selecione o veículo.`;
    else if (lido.placa_lida && veic && lido.placa_lida.replace(/\W/g, "").toUpperCase() !== veic.placa) dica.textContent = `Lido "${lido.placa_lida}", corrigido para ${veic.placa}.`;
  }
  // condutor
  const condLido = S.condutores.find((c) => c.nome === lido.condutor);
  const resp = respNaData(veic, f.data.value);
  f.dataset.condManual = "";
  const cond = r.condutor_id ? S.condutores.find((c) => c.id == r.condutor_id) : condLido || resp;
  f.condutor_id.value = cond ? cond.id : "";
  if (!registro) {
    const lc = $(`label[data-campo="condutor"]`, f), dica = $(".dica", lc);
    if (lido.condutor_lido || lido.condutor) {
      marcar("condutor", !!condLido);
      if (!condLido) dica.textContent = `Nome lido: ${lido.condutor_lido || lido.condutor} (não cadastrado)` + (resp ? ` · com a ${veic.placa} nessa data: ${resp.nome}` : "");
    } else if (resp) {
      $("i", lc).innerHTML = `<span class="tag tag-resp">com o veículo nessa data</span>`;
    }
  }
  // combustível
  f.combustivel.value = r.combustivel || lido.combustivel || veic?.combustivel_padrao || S.combustiveis[0]?.nome;
  marcar("combustivel", !!lido.combustivel);

  const setNum = (campo, v) => { f[campo].value = v ?? ""; marcar(campo, v != null && v !== ""); };
  setNum("km", r.km ?? lido.km);
  setNum("litros", r.litros ?? lido.litros);
  setNum("valor_total", r.valor_total ?? lido.valor_total);
  f.posto.value = r.posto ?? lido.posto ?? ""; if (lido.posto) marcar("posto", true);
  f.requisicao.value = r.requisicao ?? lido.requisicao ?? ""; if (lido.requisicao) marcar("requisicao", true);
  f.obs.value = r.obs ?? lido.observacao ?? "";

  S.editando = registro;
  $("#passo-envio").classList.add("oculto"); $("#passo-revisao").classList.remove("oculto");
  abrirAba("lancar"); window.scrollTo(0, 0);
  conferir();
}

// tira a marca amarela quando o usuário mexe no campo
$("#form-abast").addEventListener("input", (e) => {
  const l = e.target.closest("label[data-campo]");
  if (l && l.classList.contains("conferir")) { l.classList.remove("conferir"); l.classList.add("lido"); $("i", l).innerHTML = `<span class="tag tag-ok">conferido</span>`; }
  conferir();
});
$("#form-abast").addEventListener("change", (e) => {
  const f = e.currentTarget;
  if (e.target.name === "condutor_id") f.dataset.condManual = "1";
  if ((e.target.name === "veiculo_id" || e.target.name === "data") && !S.editando && f.dataset.condManual !== "1") {
    const resp = respNaData(S.veiculos.find((v) => v.id == f.veiculo_id.value), f.data.value);
    if (resp) {
      f.condutor_id.value = resp.id;
      const lc = $(`label[data-campo="condutor"]`, f); lc.classList.remove("conferir", "lido");
      $("i", lc).innerHTML = `<span class="tag tag-resp">com o veículo nessa data</span>`;
    }
  }
  conferir();
});

let _conf = 0;
async function conferir() {
  const f = $("#form-abast"); const id = ++_conf;
  const litros = +f.litros.value, valor = +f.valor_total.value, km = f.km.value === "" ? null : +f.km.value;
  const preco = litros > 0 && valor > 0 ? valor / litros : null;
  f.preco_calc.value = preco ? brl(preco).replace("R$", "R$ ") + " /L" : "";
  const av = [];
  const veic = S.veiculos.find((v) => v.id == f.veiculo_id.value);
  const comb = S.combustiveis.find((c) => c.nome === f.combustivel.value);
  if (preco && comb?.preco_min && (preco < comb.preco_min || preco > comb.preco_max))
    av.push(["alto", `Preço por litro ${brl(preco)} fora do normal para ${comb.nome} (${brl(comb.preco_min)} a ${brl(comb.preco_max)}). Confira litros e valor.`]);
  if (f.data.value > hojeISO()) av.push(["alto", "A data está no futuro."]);
  if (veic && veic.combustivel_padrao && comb && veic.combustivel_padrao !== comb.nome)
    av.push(["medio", `Esse veículo normalmente usa ${veic.combustivel_padrao}.`]);
  if (km == null) av.push(["medio", "Sem km: o abastecimento entra no gasto, mas não no cálculo de km/L."]);
  const resp = respNaData(veic, f.data.value);
  if (resp && f.condutor_id.value && +f.condutor_id.value !== resp.id)
    av.push(["medio", `Em ${dataBR(f.data.value)} a ${veic.placa} estava com ${resp.nome}. Confira se foi outra pessoa que abasteceu.`]);
  if (veic && !resp && veic.tipo === "Motocicleta") av.push(["medio", `A moto ${veic.placa} está sem responsável no cadastro.`]);

  if (veic && f.data.value) {
    // último km do veículo antes desta data
    let q = sb.from("comb_abastecimentos").select("id,km,data").eq("veiculo_id", veic.id).not("km", "is", null)
      .lte("data", f.data.value).order("data", { ascending: false }).order("criado_em", { ascending: false }).limit(2);
    const { data: ult } = await q;
    const ant = (ult || []).find((x) => x.id !== S.editando?.id);
    if (id !== _conf) return;
    if (ant && km != null) {
      if (km < ant.km) av.push(["alto", `Km ${num(km)} é MENOR que o último registrado (${num(ant.km)} em ${dataBR(ant.data)}).`]);
      else if (km - ant.km > (veic.tipo === "Motocicleta" ? 800 : 1500)) av.push(["medio", `Rodou ${num(km - ant.km)} km desde o último abastecimento (${dataBR(ant.data)}). Confira o km.`]);
      else if (km - ant.km > 0 && litros > 0) av.push(["ok", `Desde o último abastecimento: ${num(km - ant.km)} km → ${num((km - ant.km) / litros, 1)} km/L.`]);
    }
    // repetido?
    let dup = sb.from("comb_abastecimentos").select("id,data,valor_total,requisicao").eq("veiculo_id", veic.id).eq("data", f.data.value);
    const { data: mesmos } = await dup;
    if (id !== _conf) return;
    if ((mesmos || []).some((x) => x.id !== S.editando?.id && Math.abs(x.valor_total - valor) < 0.01))
      av.push(["alto", "Já existe um abastecimento deste veículo nesta data com o mesmo valor. Pode estar repetido."]);
  }
  if (f.requisicao.value.trim()) {
    const { data: req } = await sb.from("comb_abastecimentos").select("id,data").eq("requisicao", f.requisicao.value.trim()).limit(3);
    if (id !== _conf) return;
    const outro = (req || []).find((x) => x.id !== S.editando?.id);
    if (outro) av.push(["alto", `A requisição nº ${f.requisicao.value} já foi lançada em ${dataBR(outro.data)}.`]);
  }
  $("#avisos").innerHTML = av.map(([n, t]) => `<div class="aviso ${n === "ok" ? "" : n}" ${n === "ok" ? 'style="background:#e3f4ea;color:#1e8a4c"' : ""}>${n === "ok" ? "✔" : "⚠"} ${esc(t)}</div>`).join("");
}

$("#form-abast").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, msg = $("#salvar-msg"), btn = $("#btn-salvar");
  msg.textContent = "";
  const pend = $$("label.conferir", f).map((l) => l.firstChild.textContent.trim());
  if (pend.length && !confirm(`Ainda há campos marcados para conferir: ${pend.join(", ")}.\n\nConfirma que os dados estão corretos e deseja salvar?`)) return;
  if ($$(".aviso.alto").length && !confirm("Há alertas em vermelho. Deseja salvar mesmo assim?")) return;
  btn.disabled = true; btn.textContent = "Salvando…";
  try {
    const reg = {
      data: f.data.value, veiculo_id: +f.veiculo_id.value, condutor_id: f.condutor_id.value ? +f.condutor_id.value : null,
      combustivel: f.combustivel.value, km: f.km.value === "" ? null : +f.km.value,
      litros: +f.litros.value, valor_total: +f.valor_total.value,
      posto: f.posto.value.trim() || null, requisicao: f.requisicao.value.trim() || null, obs: f.obs.value.trim() || null,
    };
    if (S.editando) {
      reg.alterado_por = S.perfil.id; reg.alterado_em = new Date().toISOString();
      const { error } = await sb.from("comb_abastecimentos").update(reg).eq("id", S.editando.id);
      if (error) throw error;
    } else {
      if (S.arquivo) {
        const placa = S.veiculos.find((v) => v.id === reg.veiculo_id)?.placa || "SEMPLACA";
        const path = `${reg.data.slice(0, 7)}/${placa}_${reg.data}_${Date.now()}.${S.arquivo.ext}`;
        const { error: eu } = await sb.storage.from("comb-comprovantes").upload(path, S.arquivo.blob, { contentType: S.arquivo.tipo });
        if (eu) throw eu;
        reg.comprovante_path = path;
      }
      if (S.leitura && Object.keys(S.leitura).length) reg.leitura_ia = S.leitura;
      const { error } = await sb.from("comb_abastecimentos").insert(reg);
      if (error) throw error;
    }
    toast(S.editando ? "Alteração salva!" : "Abastecimento salvo!");
    voltarEnvio();
    if (reg.data.slice(0, 4) != S.ano) { S.ano = +reg.data.slice(0, 4); $("#f-ano").value = S.ano; $("#d-ano").value = S.ano; }
    await carregarDados();
  } catch (err) {
    msg.textContent = "Erro ao salvar: " + (err.message || err);
  } finally { btn.disabled = false; btn.textContent = "✔ Salvar"; }
});

/* ===================== LISTA ===================== */
function renderLista() {
  const ds = filtrados();
  const soma = (xs) => xs.reduce((a, d) => ({ v: a.v + +d.valor_total, l: a.l + +d.litros, k: a.k + (+d.km_rodado || 0), n: a.n + 1 }), { v: 0, l: 0, k: 0, n: 0 });
  const tot = soma(ds);
  $("#lista-resumo").textContent = `${ds.length} abastecimentos · ${brl(tot.v)} · ${num(tot.l, 1)} L · ${num(tot.k)} km`;
  const linha = (d) => `<tr class="clicavel" data-id="${d.id}"><td>${dataBR(d.data)}</td><td><b>${esc(d.placa)}</b></td><td>${ICONE_TIPO(d.tipo)} ${esc(d.tipo)}</td>
      <td>${esc(d.condutor || "—")}</td><td>${esc(d.combustivel)}</td><td class="num">${num(d.litros, 2)}</td>
      <td class="num">${brl(d.valor_total)}</td><td class="num">${num(d.preco_litro, 2)}</td><td class="num">${num(d.km)}</td>
      <td class="num">${num(d.km_rodado)}</td><td class="num">${d.km_rodado ? num(d.km_rodado / d.litros, 1) : "—"}</td>
      <td>${d.comprovante_path ? "📎" : ""}</td></tr>`;
  const cab = (cls, titulo, xs) => { const t = soma(xs); return `<tr class="${cls}"><td colspan="5">${titulo}</td><td class="num">${num(t.l, 1)}</td><td class="num">${brl(t.v)}</td>
      <td></td><td></td><td class="num">${num(t.k)}</td><td colspan="2">${t.n} abast.</td></tr>`; };
  const modo = $("#f-agrupar").value;
  let corpo = "";
  if (!modo) corpo = ds.map(linha).join("");
  else {
    const tipos = [...new Set(ds.map((d) => d.tipo))].sort((a, b) => ORDEM_TIPO(a) - ORDEM_TIPO(b));
    tipos.forEach((tp) => {
      const xt = ds.filter((d) => d.tipo === tp);
      corpo += cab("grupo1", `${ICONE_TIPO(tp)} ${esc(tp)}`, xt);
      const chave = modo === "veic" ? (d) => d.placa : quemUsou;
      const grupos = [...new Set(xt.map(chave))].sort((a, b) => soma(xt.filter((d) => chave(d) === b)).v - soma(xt.filter((d) => chave(d) === a)).v);
      grupos.forEach((g) => {
        const xg = xt.filter((d) => chave(d) === g);
        const extra = modo === "veic" ? "" : ` <small>(${[...new Set(xg.map((d) => d.placa))].join(", ")})</small>`;
        corpo += cab("grupo2", `${modo === "veic" ? "🔖" : "👤"} ${esc(g)}${extra}`, xg) + xg.map(linha).join("");
      });
    });
  }
  $("#tabela-lista").innerHTML = `<thead><tr><th>Data</th><th>Placa</th><th>Tipo</th><th>Condutor</th><th>Combustível</th>
    <th class="num">Litros</th><th class="num">Valor</th><th class="num">R$/L</th><th class="num">Km</th><th class="num">Km rodado</th>
    <th class="num">Km/L</th><th>Comprov.</th></tr></thead><tbody>${corpo}</tbody>`;
  $$("#tabela-lista tr.clicavel").forEach((tr) => tr.addEventListener("click", () => abrirDetalhe(+tr.dataset.id)));
}

async function abrirDetalhe(id) {
  const d = S.dados.find((x) => x.id === id); if (!d) return;
  let url = null;
  if (d.comprovante_path) {
    const { data } = await sb.storage.from("comb-comprovantes").createSignedUrl(d.comprovante_path, 3600);
    url = data?.signedUrl;
  }
  const adm = S.perfil.papel === "adm";
  $("#detalhe-corpo").innerHTML = `<h2>Abastecimento — ${esc(d.placa)} em ${dataBR(d.data)}</h2>
    <div class="detalhe"><dl>
      <dt>Veículo</dt><dd>${esc(d.placa)} · ${esc(d.tipo)} ${esc(d.modelo || "")}</dd>
      <dt>Setor</dt><dd>${esc(d.setor || "—")}</dd>
      <dt>Condutor</dt><dd>${esc(d.condutor || "—")}</dd>
      <dt>Responsável atual</dt><dd>${esc(respDe(S.veiculos.find((v) => v.id === d.veiculo_id))?.nome || "—")}</dd>
      <dt>Combustível</dt><dd>${esc(d.combustivel)}</dd>
      <dt>Litros</dt><dd>${num(d.litros, 3)}</dd>
      <dt>Valor total</dt><dd>${brl(d.valor_total)}</dd>
      <dt>Preço/litro</dt><dd>${brl(d.preco_litro)}</dd>
      <dt>Km</dt><dd>${num(d.km)} ${d.km_anterior ? `(anterior ${num(d.km_anterior)})` : ""}</dd>
      <dt>Km rodado</dt><dd>${num(d.km_rodado)} ${d.km_rodado ? `· ${num(d.km_rodado / d.litros, 1)} km/L · ${brl(d.valor_total / d.km_rodado)}/km` : ""}</dd>
      <dt>Posto</dt><dd>${esc(d.posto || "—")}</dd>
      <dt>Requisição</dt><dd>${esc(d.requisicao || "—")}</dd>
      <dt>Observação</dt><dd>${esc(d.obs || "—")}</dd>
      <dt>Origem</dt><dd>${d.origem === "planilha" ? "Importado da planilha" : "Sistema"}</dd>
    </dl><div id="det-comp" class="comp-preview"></div></div>
    ${adm ? `<div class="botoes"><button class="btn btn-perigo" id="det-excluir">Excluir</button><button class="btn btn-pri" id="det-editar">Editar</button></div>` : ""}`;
  mostrarComprovante($("#det-comp"), url, d.comprovante_path?.endsWith(".pdf") ? "application/pdf" : null);
  $("#modal-detalhe").classList.remove("oculto");
  if (adm) {
    $("#det-editar").onclick = () => { $("#modal-detalhe").classList.add("oculto"); S.arquivo = null; S.leitura = null; abrirRevisao({}, true, { ...d, _url: url }); };
    $("#det-excluir").onclick = async () => {
      if (!confirm(`Excluir o abastecimento de ${d.placa} em ${dataBR(d.data)} (${brl(d.valor_total)})? Não dá para desfazer.`)) return;
      const { error } = await sb.from("comb_abastecimentos").delete().eq("id", d.id);
      if (error) return toast("Erro: " + error.message);
      if (d.comprovante_path) await sb.storage.from("comb-comprovantes").remove([d.comprovante_path]);
      $("#modal-detalhe").classList.add("oculto"); toast("Excluído."); carregarDados();
    };
  }
}

$("#btn-csv").addEventListener("click", () => {
  const ds = filtrados();
  const cab = ["Data", "Placa", "Tipo", "Setor", "Condutor", "Combustível", "Litros", "Valor total", "Preço/L", "Km", "Km anterior", "Km rodado", "Km/L", "R$/km", "Posto", "Requisição", "Observação"];
  const n = (v, d = 2) => (v == null || v === "" || isNaN(v) ? "" : Number(v).toFixed(d).replace(".", ","));
  const linhas = ds.map((d) => [dataBR(d.data), d.placa, d.tipo, d.setor, d.condutor, d.combustivel, n(d.litros, 3), n(d.valor_total), n(d.preco_litro, 3),
    d.km ?? "", d.km_anterior ?? "", d.km_rodado ?? "", d.km_rodado ? n(d.km_rodado / d.litros) : "", d.km_rodado ? n(d.valor_total / d.km_rodado) : "",
    d.posto, d.requisicao, d.obs].map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(";"));
  const blob = new Blob(["﻿" + [cab.join(";"), ...linhas].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `abastecimentos_${S.ano}.csv`; a.click();
});

/* ===================== DASHBOARD ===================== */
function grafico(id, tipo, labels, dados, opc = {}) {
  S.graf[id]?.destroy();
  S.graf[id] = new Chart($("#" + id), {
    type: tipo, data: { labels, datasets: dados },
    options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { display: dados.length > 1 || tipo === "doughnut" } }, ...opc },
  });
}
function agrupar(ds, chave) {
  const m = new Map();
  ds.forEach((d) => {
    const k = chave(d); const a = m.get(k) || { valor: 0, litros: 0, n: 0, kmR: 0, litrosKm: 0, valorKm: 0 };
    a.valor += +d.valor_total; a.litros += +d.litros; a.n++;
    if (d.km_rodado) { a.kmR += +d.km_rodado; a.litrosKm += +d.litros; a.valorKm += +d.valor_total; }
    m.set(k, a);
  });
  return m;
}
function renderDash() {
  if (!$("#d-ano").value) return;
  const mes = $("#d-mes").value, tipo = $("#d-tipo").value, condF = $("#d-cond").value, veicF = $("#d-veic").value;
  const base = S.dados.filter((d) => (!tipo || d.tipo === tipo) && (!condF || d.condutor_id == condF) && (!veicF || d.veiculo_id == veicF));
  const ds = base.filter((d) => !mes || d.mes == mes);
  const t = agrupar(ds, () => "t").get("t") || { valor: 0, litros: 0, n: 0, kmR: 0, litrosKm: 0, valorKm: 0 };
  const kpi = (ic, r, v) => `<div class="kpi"><span class="kpi-ic">${ic}</span><span>${r}</span><strong>${v}</strong></div>`;
  $("#kpis").innerHTML = kpi("💰", "Valor abastecido", brl(t.valor)) + kpi("⛽", "Litros", num(t.litros, 1)) + kpi("🧾", "Abastecimentos", num(t.n)) +
    kpi("🛣️", "Km rodados", num(t.kmR)) + kpi("🏷️", "Preço médio/L", brl(t.litros ? t.valor / t.litros : null)) +
    kpi("📏", "Custo por km", t.kmR ? brl(t.valorKm / t.kmR) : "—");

  const pm = agrupar(base, (d) => d.mes);
  const meses = MESES.map((m) => m.slice(0, 3));
  grafico("g-mes", "bar", meses, [{ label: "R$", data: MESES.map((_, i) => +(pm.get(i + 1)?.valor || 0).toFixed(2)),
    backgroundColor: MESES.map((_, i) => (mes && i + 1 != mes ? "#c9d6ea" : CORES[i % CORES.length])), borderRadius: 8, maxBarThickness: 48 }]);
  grafico("g-litros", "line", meses, [{ label: "Litros", data: MESES.map((_, i) => (pm.get(i + 1) ? +pm.get(i + 1).litros.toFixed(1) : null)),
    borderColor: "#7DC243", backgroundColor: "rgba(125,194,67,.25)", fill: true, tension: .35, pointRadius: 5, pointBackgroundColor: "#F26B21" }]);
  const pv = [...agrupar(ds, (d) => d.placa).entries()].sort((a, b) => b[1].valor - a[1].valor);
  grafico("g-veic", "bar", pv.map((x) => x[0]), [{ label: "R$", data: pv.map((x) => +x[1].valor.toFixed(2)), backgroundColor: pv.map((_, i) => CORES[i % CORES.length]), borderRadius: 6, maxBarThickness: 28 }],
    { indexAxis: "y", scales: { y: { ticks: { autoSkip: false } } } });

  // condutor separado dentro de cada Tipo (Motocicleta / Pickup)
  const chaveTC = (d) => `${d.tipo}|${quemUsou(d)}`;
  const ptc = [...agrupar(ds, chaveTC).entries()].map(([k, a]) => { const [tp, nome] = k.split("|"); return { tp, nome, a }; })
    .sort((x, y) => ORDEM_TIPO(x.tp) - ORDEM_TIPO(y.tp) || y.a.valor - x.a.valor);
  const corTipo = { Motocicleta: "#F26B21", Pickup: "#1E5AA8" };
  grafico("g-cond", "bar", ptc.map((x) => `${ICONE_TIPO(x.tp)} ${x.nome}`), [{ label: "R$", data: ptc.map((x) => +x.a.valor.toFixed(2)),
    backgroundColor: ptc.map((x) => corTipo[x.tp] || "#7B4FD6"), borderRadius: 6, maxBarThickness: 28 }],
    { indexAxis: "y", scales: { y: { ticks: { autoSkip: false } } } });
  const pc = [...agrupar(ds, (d) => d.combustivel).entries()];
  grafico("g-comb", "doughnut", pc.map((x) => x[0]), [{ data: pc.map((x) => +x[1].valor.toFixed(2)), backgroundColor: ["#1E5AA8", "#7DC243", "#F26B21", "#7B4FD6"], borderWidth: 3 }]);

  const kmlDe = (a) => (a.litrosKm ? a.kmR / a.litrosKm : null);
  const porTipo = agrupar(ds, (d) => d.tipo);
  const linhaTipo = (tp, cols) => { const a = porTipo.get(tp);
    return `<tr class="grupo1"><td colspan="${cols - 6}">${ICONE_TIPO(tp)} ${esc(tp)}</td><td class="num">${a.n}</td><td class="num">${brl(a.valor)}</td>
      <td class="num">${num(a.litros, 1)}</td><td class="num">${num(a.kmR)}</td><td class="num">${num(kmlDe(a), 1)}</td><td class="num">${a.kmR ? brl(a.valorKm / a.kmR) : "—"}</td></tr>`; };

  // desempenho por condutor, dentro de cada tipo
  let html = "", tpAnt = null;
  ptc.forEach(({ tp, nome, a }) => {
    if (tp !== tpAnt) { html += linhaTipo(tp, 9); tpAnt = tp; }
    const xs = ds.filter((d) => d.tipo === tp && quemUsou(d) === nome);
    const c = S.condutores.find((x) => x.nome === nome);
    const hoje = c ? S.veiculos.filter((v) => v.condutor_id === c.id).map((v) => v.placa).join(", ") : "";
    html += `<tr><td>&nbsp;&nbsp;👤 <b>${esc(nome)}</b></td><td>${esc([...new Set(xs.map((d) => d.placa))].join(", "))}</td><td>${esc(hoje || "—")}</td>
      <td class="num">${a.n}</td><td class="num">${brl(a.valor)}</td><td class="num">${num(a.litros, 1)}</td><td class="num">${num(a.kmR)}</td>
      <td class="num"><b>${num(kmlDe(a), 1)}</b></td><td class="num">${a.kmR ? brl(a.valorKm / a.kmR) : "—"}</td></tr>`;
  });
  $("#tabela-cond-desemp").innerHTML = `<thead><tr><th>Condutor</th><th>Veículos usados</th><th>Responsável hoje por</th><th class="num">Abast.</th><th class="num">Valor</th>
    <th class="num">Litros</th><th class="num">Km rodados</th><th class="num">Km/L</th><th class="num">R$/km</th></tr></thead><tbody>${html}</tbody>`;

  // desempenho por veículo, dentro de cada tipo
  const info = new Map(ds.map((d) => [d.placa, d]));
  const pvt = [...pv].sort((x, y) => ORDEM_TIPO(info.get(x[0]).tipo) - ORDEM_TIPO(info.get(y[0]).tipo) || y[1].valor - x[1].valor);
  html = ""; tpAnt = null;
  pvt.forEach(([placa, a]) => {
    const i = info.get(placa); const mt = porTipo.get(i.tipo);
    if (i.tipo !== tpAnt) { html += linhaTipo(i.tipo, 12); tpAnt = i.tipo; }
    const kml = kmlDe(a), med = kmlDe(mt);
    const conds = [...new Set(ds.filter((d) => d.placa === placa && d.condutor).map((d) => d.condutor))].join(", ");
    const resp = respDe(S.veiculos.find((v) => v.placa === placa));
    html += `<tr class="${kml && med && kml < med * 0.8 ? "ruim" : ""}"><td><b>${esc(placa)}</b></td><td>${esc(i.setor || "")}</td>
      <td>${resp ? `<span class="chip">👤 ${esc(resp.nome)}</span>` : "—"}</td><td>${esc(conds || "—")}</td><td class="num">${num(med, 1)}</td><td></td>
      <td class="num">${a.n}</td><td class="num">${brl(a.valor)}</td><td class="num">${num(a.litros, 1)}</td><td class="num">${num(a.kmR)}</td>
      <td class="num"><b>${num(kml, 1)}</b></td><td class="num">${a.kmR ? brl(a.valorKm / a.kmR) : "—"}</td></tr>`;
  });
  $("#tabela-desemp").innerHTML = `<thead><tr><th>Placa</th><th>Setor</th><th>Responsável atual</th><th>Condutores no período</th><th class="num">Média km/L do tipo</th><th></th>
    <th class="num">Abast.</th><th class="num">Valor</th><th class="num">Litros</th><th class="num">Km rodados</th><th class="num">Km/L</th><th class="num">R$/km</th></tr></thead><tbody>${html}</tbody>`;
}

/* ===================== ALERTAS ===================== */
function renderAlertas() {
  const al = [];
  const comb = Object.fromEntries(S.combustiveis.map((c) => [c.nome, c]));
  const vistos = new Map();
  [...S.dados].reverse().forEach((d) => {
    const c = comb[d.combustivel];
    if (d.km == null) al.push([d, "medio", "Sem km informado"]);
    if (d.km != null && d.km_anterior != null && d.km < d.km_anterior) al.push([d, "alto", `Km voltou: ${num(d.km_anterior)} → ${num(d.km)}`]);
    if (d.km_rodado > (d.tipo === "Motocicleta" ? 800 : 1500)) al.push([d, "medio", `Salto de ${num(d.km_rodado)} km desde o abastecimento anterior`]);
    if (c?.preco_min && (d.preco_litro < c.preco_min || d.preco_litro > c.preco_max)) al.push([d, "medio", `Preço ${brl(d.preco_litro)}/L fora da faixa de ${c.nome}`]);
    const k = `${d.veiculo_id}|${d.data}|${(+d.valor_total).toFixed(2)}`;
    if (vistos.has(k)) al.push([d, "alto", "Possível lançamento repetido (mesmo veículo, data e valor)"]); else vistos.set(k, d);
  });
  $("#qtd-alertas").textContent = al.filter((a) => a[1] === "alto").length || "";
  $("#tabela-alertas").innerHTML = `<thead><tr><th>Data</th><th>Placa</th><th>Condutor</th><th class="num">Valor</th><th>Alerta</th></tr></thead><tbody>` +
    (al.length ? al.sort((a, b) => (a[1] === b[1] ? (a[0].data < b[0].data ? 1 : -1) : a[1] === "alto" ? -1 : 1)).map(([d, n, t]) =>
      `<tr class="clicavel" data-id="${d.id}"><td>${dataBR(d.data)}</td><td>${esc(d.placa)}</td><td>${esc(d.condutor || "—")}</td><td class="num">${brl(d.valor_total)}</td>
      <td><span class="aviso ${n}" style="padding:2px 8px">${esc(t)}</span></td></tr>`).join("")
      : `<tr><td colspan="5">Nenhum alerta no ano selecionado. 👍</td></tr>`) + "</tbody>";
  $$("#tabela-alertas tr.clicavel").forEach((tr) => tr.addEventListener("click", () => abrirDetalhe(+tr.dataset.id)));
}

/* ===================== CADASTROS (ADM) ===================== */
function renderCadastros() {
  const fv = $("#form-veic");
  fv.combustivel_padrao.innerHTML = `<option value="">— escolha —</option>` + S.combustiveis.map((c) => `<option>${esc(c.nome)}</option>`).join("");
  const vs = [...S.veiculos].sort((a, b) => ORDEM_TIPO(a.tipo) - ORDEM_TIPO(b.tipo) || a.placa.localeCompare(b.placa));
  let html = "", tpAnt = null;
  vs.forEach((v) => {
    if (v.tipo !== tpAnt) { html += `<tr class="grupo1"><td colspan="9">${ICONE_TIPO(v.tipo)} ${esc(v.tipo)} <small>(${vs.filter((x) => x.tipo === v.tipo).length})</small></td></tr>`; tpAnt = v.tipo; }
    const r = respDe(v), ha = histAtual(v.id), temp = ha?.tipo === "temporaria", ant = temp ? histAnterior(v.id) : null;
    html += `<tr class="clicavel" data-id="${v.id}"><td><b>${esc(v.placa)}</b></td>
      <td>${r ? `<span class="chip">👤 ${esc(r.nome)}</span>` : `<span class="chip chip-vazio">sem responsável</span>`}
          ${temp ? `<span class="chip chip-temp" title="Troca temporária desde ${dataBR(ha.inicio)}">⏳ temporário · volta p/ ${esc(nomeCond(ant?.condutor_id))}</span>` : ""}</td>
      <td class="acoes"><button class="btn btn-laranja btn-peq btn-alterar" data-id="${v.id}">🔁 Alterar</button>
          ${temp ? `<button class="btn btn-verde btn-peq btn-retornar" data-id="${v.id}">🔙 Retornar</button>` : ""}</td>
      <td>${esc(v.marca || "")}</td><td>${esc(v.modelo || "")}</td>
      <td>${esc(v.setor || "")}</td><td>${esc(v.combustivel_padrao || "")}</td><td>${v.ativo ? "✅ Ativo" : "⛔ Inativo"}</td>
      <td>${ha ? dataBR(ha.inicio) : "—"}</td></tr>`;
  });
  $("#tabela-veic").innerHTML = `<thead><tr><th>Placa</th><th>Responsável (usuário)</th><th></th><th>Marca</th><th>Modelo</th><th>Setor</th><th>Combustível</th><th>Situação</th><th>Desde</th></tr></thead><tbody>${html}</tbody>`;
  $$("#tabela-veic tr.clicavel").forEach((tr) => tr.addEventListener("click", (e) => {
    if (e.target.closest(".acoes")) return;
    abrirVeiculo(S.veiculos.find((x) => x.id == tr.dataset.id));
  }));
  $$("#tabela-veic .btn-alterar").forEach((b) => b.addEventListener("click", () => abrirAlterarResp(+b.dataset.id, false)));
  $$("#tabela-veic .btn-retornar").forEach((b) => b.addEventListener("click", () => abrirAlterarResp(+b.dataset.id, true)));

  // histórico geral de trocas e retornos
  const veic = (id) => S.veiculos.find((v) => v.id === id);
  const hs = [...(S.hist || [])].sort((a, b) => (a.inicio < b.inicio ? 1 : a.inicio > b.inicio ? -1 : b.id - a.id));
  $("#tabela-hist").innerHTML = `<thead><tr><th>A partir de</th><th>Placa</th><th>Tipo</th><th>Movimento</th><th>De</th><th>Para</th><th>Até</th><th>Motivo</th><th>Registrado por</th></tr></thead><tbody>` +
    (hs.length ? hs.map((h) => {
      const v = veic(h.veiculo_id) || {}; const doVeic = S.hist.filter((x) => x.veiculo_id === h.veiculo_id);
      const ant = doVeic[doVeic.indexOf(h) - 1];
      return `<tr class="mov-${h.tipo}"><td>${dataBR(h.inicio)}</td><td><b>${esc(v.placa || "")}</b></td><td>${ICONE_TIPO(v.tipo)}</td><td>${TIPOS_TROCA[h.tipo] || h.tipo}</td>
        <td>${ant ? esc(nomeCond(ant.condutor_id)) : "—"}</td><td><b>${esc(nomeCond(h.condutor_id))}</b></td><td>${h.fim ? dataBR(h.fim) : "<b>atual</b>"}</td>
        <td>${esc(h.motivo || "")}</td><td>${esc(S.nomesUsu?.[h.alterado_por] || (h.alterado_por ? "—" : "importação"))}</td></tr>`;
    }).join("") : `<tr><td colspan="9">Nenhuma troca registrada.</td></tr>`) + "</tbody>";

  const fc = $("#form-cond");
  fc.veiculo.innerHTML = `<option value="">— não atribuir agora —</option>` +
    [...S.veiculos].filter((v) => v.ativo).sort((a, b) => ORDEM_TIPO(a.tipo) - ORDEM_TIPO(b.tipo) || a.placa.localeCompare(b.placa))
      .map((v) => `<option value="${v.id}">${ICONE_TIPO(v.tipo)} ${esc(v.placa)}${respDe(v) ? " · hoje: " + esc(respDe(v).nome) : " · sem responsável"}</option>`).join("");
  $("#tabela-cond").innerHTML = `<thead><tr><th>Nome</th><th>Responsável hoje por</th><th>Situação</th><th class="num">Abastecimentos no ano</th></tr></thead><tbody>` +
    S.condutores.map((c) => `<tr class="clicavel" data-id="${c.id}"><td><b>${esc(c.nome)}</b></td>
      <td>${esc(S.veiculos.filter((v) => v.condutor_id === c.id).map((v) => `${ICONE_TIPO(v.tipo)} ${v.placa}`).join(", ") || "—")}</td><td>${c.ativo ? "✅ Ativo" : "⛔ Inativo"}</td>
      <td class="num">${S.dados.filter((d) => d.condutor_id === c.id).length}</td></tr>`).join("") + "</tbody>";
  $$("#tabela-cond tr.clicavel").forEach((tr) => tr.addEventListener("click", () => {
    abrirCondutor(S.condutores.find((x) => x.id == tr.dataset.id));
  }));
}

/* ---------- ALTERAR / RETORNAR RESPONSÁVEL (com senha) ---------- */
async function abrirAlterarResp(veicId, retorno, condPre = null) {
  const v = S.veiculos.find((x) => x.id === veicId); if (!v) return;
  const f = $("#form-resp"); f.reset();
  f.veiculo_id.value = v.id; f.dataset.retorno = retorno ? "1" : "";
  const atual = respDe(v), ha = histAtual(v.id), ant = histAnterior(v.id);
  $("#resp-titulo").textContent = retorno ? "🔙 Retornar veículo ao responsável anterior" : "🔁 Alterar responsável do veículo";
  $("#resp-veic").innerHTML = `${ICONE_TIPO(v.tipo)} <b>${esc(v.placa)}</b> · ${esc(v.tipo)} ${esc(v.modelo || "")}`;
  $("#resp-atual").innerHTML = (atual ? `👤 <b>${esc(atual.nome)}</b>` : "<i>sem responsável</i>") + (ha ? ` <small>desde ${dataBR(ha.inicio)}${ha.tipo === "temporaria" ? " (temporário)" : ""}</small>` : "");
  $$(".so-troca", f).forEach((x) => x.classList.toggle("oculto", retorno));
  $("#resp-volta").classList.toggle("oculto", !retorno);
  $("#resp-volta").innerHTML = retorno ? `O veículo volta para <b>👤 ${esc(nomeCond(ant?.condutor_id))}</b>. O retorno fica registrado no histórico.` : "";
  f.condutor_id.innerHTML = `<option value="">— selecione —</option><option value="__novo">➕ Cadastrar novo condutor…</option>` +
    S.condutores.filter((c) => c.ativo).map((c) => `<option value="${c.id}" ${atual?.id === c.id ? "disabled" : ""}>${esc(c.nome)}${atual?.id === c.id ? " (atual)" : ""}</option>`).join("") +
    `<option value="__nenhum">— deixar sem responsável —</option>`;
  f.condutor_id.value = condPre && condPre !== atual?.id ? String(condPre) : ""; f.condutor_id.required = !retorno;
  mostrarNovoCond();
  f.data.value = hojeISO(); f.data.min = ha?.inicio || "";
  f.motivo.placeholder = retorno ? "ex.: voltou das férias, moto saiu da oficina…" : "ex.: férias, oficina, desligamento…";
  $("#resp-msg").textContent = "";
  $("#btn-resp-salvar").textContent = retorno ? "🔒 Confirmar retorno" : "🔒 Confirmar alteração";
  const hs = (S.hist || []).filter((h) => h.veiculo_id === v.id).slice().reverse();
  $("#resp-hist").innerHTML = hs.length
    ? `<table class="tabela"><thead><tr><th>Movimento</th><th>Responsável</th><th>De</th><th>Até</th><th>Motivo</th></tr></thead><tbody>` +
      hs.map((h) => `<tr class="mov-${h.tipo}"><td>${TIPOS_TROCA[h.tipo] || h.tipo}</td><td>${esc(nomeCond(h.condutor_id))}</td><td>${dataBR(h.inicio)}</td>
        <td>${h.fim ? dataBR(h.fim) : "<b>atual</b>"}</td><td>${esc(h.motivo || "")}</td></tr>`).join("") + "</tbody></table>"
    : "<p class='legenda'>Sem histórico ainda.</p>";
  $("#modal-resp").classList.remove("oculto");
}
function mostrarNovoCond() {
  const f = $("#form-resp"), novo = f.condutor_id.value === "__novo" && f.dataset.retorno !== "1";
  $("#resp-novo").classList.toggle("oculto", !novo);
  f.novo_nome.required = novo;
  if (novo) setTimeout(() => f.novo_nome.focus(), 50);
}
$("#form-resp select[name=condutor_id]")?.addEventListener("change", mostrarNovoCond);

$("#form-resp")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, msg = $("#resp-msg"), btn = $("#btn-resp-salvar"), retorno = f.dataset.retorno === "1";
  msg.textContent = "";
  if (!f.senha.value) { msg.textContent = "Digite a sua senha para confirmar."; return; }
  const texto = btn.textContent;
  btn.disabled = true; btn.textContent = "Confirmando…";
  // novo condutor: cadastra (ou reaproveita se o nome já existir) e já atribui ao veículo
  let condId = null, criado = null;
  if (!retorno && f.condutor_id.value === "__novo") {
    const nome = f.novo_nome.value.trim().replace(/\s+/g, " ");
    const existe = S.condutores.find((c) => c.nome.toLowerCase() === nome.toLowerCase());
    if (existe) condId = existe.id;
    else {
      const { data: nc, error: en } = await sb.from("comb_condutores").insert({ nome, ativo: true }).select().single();
      if (en) { btn.disabled = false; btn.textContent = texto; msg.textContent = "Erro ao cadastrar o condutor: " + en.message; return; }
      condId = nc.id; criado = nc.id;
    }
  } else if (!retorno && f.condutor_id.value && f.condutor_id.value !== "__nenhum") condId = +f.condutor_id.value;
  const { error } = await sb.rpc("comb_trocar_responsavel", {
    p_veiculo: +f.veiculo_id.value, p_condutor: retorno ? null : condId,
    p_data: f.data.value || null, p_motivo: f.motivo.value, p_senha: f.senha.value,
    p_tipo: retorno ? "retorno" : f.querySelector("input[name=tipo]:checked")?.value || "troca",
  });
  btn.disabled = false; btn.textContent = texto;
  if (error) {
    if (criado) await sb.from("comb_condutores").delete().eq("id", criado); // desfaz o cadastro se a troca não foi aceita
    msg.textContent = error.message; return;
  }
  $("#modal-resp").classList.add("oculto");
  toast(retorno ? "Retorno registrado! 🔙" : criado ? "Condutor cadastrado e atribuído ao veículo! 🎉" : "Responsável alterado! 🎉");
  await carregarCadastros(); montarSelectsFiltro(); renderCadastros(); renderDash();
});
async function salvarCad(tabela, form, reg) {
  const id = form.id.value;
  const { data, error } = id ? await sb.from(tabela).update(reg).eq("id", id).select().single() : await sb.from(tabela).insert(reg).select().single();
  if (error) { toast("Erro: " + (error.message.includes("duplicate") ? "já existe um cadastro igual." : error.message)); return null; }
  form.reset(); form.id.value = ""; toast("Salvo!");
  await carregarCadastros(); montarSelectsFiltro(); renderCadastros();
  return { registro: data, novo: !id };
}
function montarSelectsFiltro() { cascataLista(); cascataDash(); }
$("#form-veic")?.addEventListener("submit", async (e) => {
  e.preventDefault(); const f = e.target;
  const r = await salvarCad("comb_veiculos", f, { placa: f.placa.value.toUpperCase().replace(/[^A-Z0-9]/g, ""), tipo: f.tipo.value, marca: f.marca.value || null,
    modelo: f.modelo.value || null, setor: f.setor.value || null, combustivel_padrao: f.combustivel_padrao.value || null, ativo: f.ativo.checked });
  if (r) $("#modal-veic").classList.add("oculto");
  if (r?.novo && r.registro) abrirAlterarResp(r.registro.id, false); // veículo novo → definir o responsável
});
$("#form-cond")?.addEventListener("submit", async (e) => {
  e.preventDefault(); const f = e.target; const veic = f.veiculo.value;
  const r = await salvarCad("comb_condutores", f, { nome: f.nome.value.trim().replace(/\s+/g, " "), ativo: f.ativo.checked });
  if (r) $("#modal-cond").classList.add("oculto");
  if (r?.registro && veic) abrirAlterarResp(+veic, false, r.registro.id); // abre a troca já com o condutor escolhido (pede a senha)
});
/* janelas de novo / editar veículo e condutor */
function abrirVeiculo(v = null) {
  const f = $("#form-veic"); f.reset(); f.id.value = "";
  if (v) { ["id", "placa", "tipo", "marca", "modelo", "setor", "combustivel_padrao"].forEach((k) => (f[k].value = v[k] ?? "")); f.ativo.checked = v.ativo; }
  $("#veic-titulo").textContent = v ? `✏️ Editar veículo ${v.placa}` : "➕ Novo veículo";
  $("#veic-dica").classList.toggle("oculto", !!v);
  $("#modal-veic").classList.remove("oculto"); setTimeout(() => f.placa.focus(), 50);
}
function abrirCondutor(c = null) {
  const f = $("#form-cond"); f.reset(); f.id.value = "";
  if (c) { f.id.value = c.id; f.nome.value = c.nome; f.ativo.checked = c.ativo; }
  $("#cond-titulo").textContent = c ? `✏️ Editar condutor ${c.nome}` : "➕ Novo condutor";
  $("#modal-cond").classList.remove("oculto"); setTimeout(() => f.nome.focus(), 50);
}
$("#btn-novo-veic")?.addEventListener("click", () => abrirVeiculo());
$("#btn-novo-cond")?.addEventListener("click", () => abrirCondutor());

/* ===================== USUÁRIOS (ADM) ===================== */
async function admUsuarios(body) {
  const { data, error } = await sb.functions.invoke("admin-usuarios", { body });
  if (error || data?.erro) {
    let t = data?.erro; try { t = t || (await error.context.json()).erro; } catch { /* */ }
    toast("Erro: " + (t || error?.message), 5000); return false;
  }
  toast(data.mensagem, 5000); return true;
}
async function renderUsuarios() {
  const { data } = await sb.from("comb_perfis").select("*").order("usuario");
  $("#tabela-usu").innerHTML = `<thead><tr><th>Usuário</th><th>Nome</th><th>Papel</th><th>Situação</th><th>Senha</th><th></th></tr></thead><tbody>` +
    (data || []).map((u) => `<tr data-u="${esc(u.usuario)}"><td>${esc(u.usuario)}</td><td>${esc(u.nome)}</td>
      <td><select class="u-papel" ${u.id === S.perfil.id ? "disabled" : ""}>${Object.entries(PAPEIS).map(([k, t]) => `<option value="${k}" ${k === u.papel ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td>${u.ativo ? "Ativo" : "Inativo"}</td><td>${u.trocar_senha ? "provisória" : "definida"}</td>
      <td>${u.id === S.perfil.id ? "" : `<button class="btn btn-sec btn-peq u-reset">Senha 123456</button>
        <button class="btn ${u.ativo ? "btn-perigo" : "btn-sec"} btn-peq u-ativo" data-ativo="${!u.ativo}">${u.ativo ? "Desativar" : "Reativar"}</button>`}</td></tr>`).join("") + "</tbody>";
  $$("#tabela-usu .u-papel").forEach((s) => s.addEventListener("change", async () => { await admUsuarios({ acao: "alterar", usuario: s.closest("tr").dataset.u, papel: s.value }); }));
  $$("#tabela-usu .u-reset").forEach((b) => b.addEventListener("click", async () => {
    const u = b.closest("tr").dataset.u; if (confirm(`Voltar a senha de ${u} para 123456?`)) { await admUsuarios({ acao: "resetar", usuario: u }); renderUsuarios(); }
  }));
  $$("#tabela-usu .u-ativo").forEach((b) => b.addEventListener("click", async () => {
    await admUsuarios({ acao: "alterar", usuario: b.closest("tr").dataset.u, ativo: b.dataset.ativo === "true" }); renderUsuarios();
  }));
}
$("#form-usu")?.addEventListener("submit", async (e) => {
  e.preventDefault(); const f = e.target;
  if (await admUsuarios({ acao: "criar", usuario: f.usuario.value, nome: f.nome.value, papel: f.papel.value })) { f.reset(); renderUsuarios(); }
});

/* ===================== INÍCIO ===================== */
(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session) iniciar();
})();
