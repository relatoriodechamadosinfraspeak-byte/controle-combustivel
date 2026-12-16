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
}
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
  ["#f-mes", "#d-mes"].forEach((s) => opcoes($(s), MESES.map((m, i) => [i + 1, m])));
  opcoes($("#f-veic"), S.veiculos.map((v) => [v.id, `${v.placa} – ${v.tipo}`]));
  opcoes($("#f-cond"), S.condutores.map((c) => [c.id, c.nome]));
  opcoes($("#f-comb"), S.combustiveis.map((c) => [c.nome, c.nome]));
  ["#f-ano", "#d-ano"].forEach((s) => $(s).addEventListener("change", async (e) => {
    S.ano = +e.target.value; $("#f-ano").value = S.ano; $("#d-ano").value = S.ano; await carregarDados();
  }));
  ["#f-mes", "#f-veic", "#f-cond", "#f-comb"].forEach((s) => $(s).addEventListener("change", renderLista));
  ["#d-mes", "#d-tipo"].forEach((s) => $(s).addEventListener("change", renderDash));
}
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
  const cond = r.condutor_id ? S.condutores.find((c) => c.id == r.condutor_id) : S.condutores.find((c) => c.nome === lido.condutor);
  f.condutor_id.value = cond ? cond.id : "";
  if (lido.condutor_lido || lido.condutor) {
    marcar("condutor", !!cond);
    if (!cond && !registro) $(`label[data-campo="condutor"] .dica`, f).textContent = `Nome lido: ${lido.condutor_lido || lido.condutor} (não cadastrado)`;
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
$("#form-abast").addEventListener("change", conferir);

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
  const tot = ds.reduce((a, d) => ({ v: a.v + +d.valor_total, l: a.l + +d.litros, k: a.k + (+d.km_rodado || 0) }), { v: 0, l: 0, k: 0 });
  $("#lista-resumo").textContent = `${ds.length} abastecimentos · ${brl(tot.v)} · ${num(tot.l, 1)} L · ${num(tot.k)} km`;
  $("#tabela-lista").innerHTML = `<thead><tr><th>Data</th><th>Placa</th><th>Tipo</th><th>Condutor</th><th>Combustível</th>
    <th class="num">Litros</th><th class="num">Valor</th><th class="num">R$/L</th><th class="num">Km</th><th class="num">Km rodado</th>
    <th class="num">Km/L</th><th>Comprov.</th></tr></thead><tbody>` +
    ds.map((d) => `<tr class="clicavel" data-id="${d.id}"><td>${dataBR(d.data)}</td><td>${esc(d.placa)}</td><td>${esc(d.tipo)}</td>
      <td>${esc(d.condutor || "—")}</td><td>${esc(d.combustivel)}</td><td class="num">${num(d.litros, 2)}</td>
      <td class="num">${brl(d.valor_total)}</td><td class="num">${num(d.preco_litro, 2)}</td><td class="num">${num(d.km)}</td>
      <td class="num">${num(d.km_rodado)}</td><td class="num">${d.km_rodado ? num(d.km_rodado / d.litros, 1) : "—"}</td>
      <td>${d.comprovante_path ? "📎" : ""}</td></tr>`).join("") + "</tbody>";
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
  const mes = $("#d-mes").value, tipo = $("#d-tipo").value;
  const base = S.dados.filter((d) => !tipo || d.tipo === tipo);
  const ds = base.filter((d) => !mes || d.mes == mes);
  const t = agrupar(ds, () => "t").get("t") || { valor: 0, litros: 0, n: 0, kmR: 0, litrosKm: 0, valorKm: 0 };
  const kpi = (r, v) => `<div class="kpi"><span>${r}</span><strong>${v}</strong></div>`;
  $("#kpis").innerHTML = kpi("Valor abastecido", brl(t.valor)) + kpi("Litros", num(t.litros, 1)) + kpi("Abastecimentos", num(t.n)) +
    kpi("Km rodados", num(t.kmR)) + kpi("Preço médio/L", brl(t.litros ? t.valor / t.litros : null)) +
    kpi("Custo por km", t.kmR ? brl(t.valorKm / t.kmR) : "—");

  const pm = agrupar(base, (d) => d.mes);
  const cor = "#2e75b6";
  grafico("g-mes", "bar", MESES.map((m) => m.slice(0, 3)), [{ label: "R$", data: MESES.map((_, i) => +(pm.get(i + 1)?.valor || 0).toFixed(2)), backgroundColor: MESES.map((_, i) => (mes && i + 1 != mes ? "#bcd3ea" : cor)) }]);
  grafico("g-litros", "bar", MESES.map((m) => m.slice(0, 3)), [{ label: "Litros", data: MESES.map((_, i) => +(pm.get(i + 1)?.litros || 0).toFixed(1)), backgroundColor: "#1e8a4c" }]);
  const pv = [...agrupar(ds, (d) => d.placa).entries()].sort((a, b) => b[1].valor - a[1].valor);
  grafico("g-veic", "bar", pv.map((x) => x[0]), [{ label: "R$", data: pv.map((x) => +x[1].valor.toFixed(2)), backgroundColor: cor }], { indexAxis: "y", scales: { y: { ticks: { autoSkip: false } } } });
  const pc = [...agrupar(ds, (d) => d.combustivel).entries()];
  grafico("g-comb", "doughnut", pc.map((x) => x[0]), [{ data: pc.map((x) => +x[1].valor.toFixed(2)), backgroundColor: ["#2e75b6", "#1e8a4c", "#e9a23b", "#8e44ad"] }]);

  // desempenho por veículo, comparando com a média do tipo
  const porTipo = agrupar(ds, (d) => d.tipo);
  const info = new Map(ds.map((d) => [d.placa, d]));
  $("#tabela-desemp").innerHTML = `<thead><tr><th>Placa</th><th>Tipo</th><th>Setor</th><th>Condutores no período</th><th class="num">Abast.</th>
    <th class="num">Valor</th><th class="num">Litros</th><th class="num">Km rodados</th><th class="num">Km/L</th><th class="num">Média do tipo</th><th class="num">R$/km</th></tr></thead><tbody>` +
    pv.map(([placa, a]) => {
      const i = info.get(placa); const mt = porTipo.get(i.tipo);
      const kml = a.litrosKm ? a.kmR / a.litrosKm : null, med = mt.litrosKm ? mt.kmR / mt.litrosKm : null;
      const conds = [...new Set(ds.filter((d) => d.placa === placa && d.condutor).map((d) => d.condutor))].join(", ");
      return `<tr class="${kml && med && kml < med * 0.8 ? "ruim" : ""}"><td>${esc(placa)}</td><td>${esc(i.tipo)}</td><td>${esc(i.setor || "")}</td><td>${esc(conds || "—")}</td>
        <td class="num">${a.n}</td><td class="num">${brl(a.valor)}</td><td class="num">${num(a.litros, 1)}</td><td class="num">${num(a.kmR)}</td>
        <td class="num"><b>${num(kml, 1)}</b></td><td class="num">${num(med, 1)}</td><td class="num">${a.kmR ? brl(a.valorKm / a.kmR) : "—"}</td></tr>`;
    }).join("") + "</tbody>";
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
  fv.combustivel_padrao.innerHTML = `<option value="">Combustível padrão</option>` + S.combustiveis.map((c) => `<option>${esc(c.nome)}</option>`).join("");
  $("#tabela-veic").innerHTML = `<thead><tr><th>Placa</th><th>Tipo</th><th>Marca</th><th>Modelo</th><th>Setor</th><th>Combustível</th><th>Situação</th></tr></thead><tbody>` +
    S.veiculos.map((v) => `<tr class="clicavel" data-id="${v.id}"><td>${esc(v.placa)}</td><td>${esc(v.tipo)}</td><td>${esc(v.marca || "")}</td><td>${esc(v.modelo || "")}</td>
      <td>${esc(v.setor || "")}</td><td>${esc(v.combustivel_padrao || "")}</td><td>${v.ativo ? "Ativo" : "Inativo"}</td></tr>`).join("") + "</tbody>";
  $$("#tabela-veic tr.clicavel").forEach((tr) => tr.addEventListener("click", () => {
    const v = S.veiculos.find((x) => x.id == tr.dataset.id);
    ["id", "placa", "tipo", "marca", "modelo", "setor", "combustivel_padrao"].forEach((k) => (fv[k].value = v[k] ?? ""));
    fv.ativo.checked = v.ativo; fv.placa.focus();
  }));
  const fc = $("#form-cond");
  $("#tabela-cond").innerHTML = `<thead><tr><th>Nome</th><th>Situação</th><th class="num">Abastecimentos no ano</th></tr></thead><tbody>` +
    S.condutores.map((c) => `<tr class="clicavel" data-id="${c.id}"><td>${esc(c.nome)}</td><td>${c.ativo ? "Ativo" : "Inativo"}</td>
      <td class="num">${S.dados.filter((d) => d.condutor_id === c.id).length}</td></tr>`).join("") + "</tbody>";
  $$("#tabela-cond tr.clicavel").forEach((tr) => tr.addEventListener("click", () => {
    const c = S.condutores.find((x) => x.id == tr.dataset.id); fc.id.value = c.id; fc.nome.value = c.nome; fc.ativo.checked = c.ativo; fc.nome.focus();
  }));
}
async function salvarCad(tabela, form, reg) {
  const id = form.id.value;
  const { error } = id ? await sb.from(tabela).update(reg).eq("id", id) : await sb.from(tabela).insert(reg);
  if (error) return toast("Erro: " + (error.message.includes("duplicate") ? "já existe um cadastro igual." : error.message));
  form.reset(); form.id.value = ""; toast("Salvo!");
  await carregarCadastros(); montarSelectsFiltro(); renderCadastros();
}
function montarSelectsFiltro() {
  opcoes($("#f-veic"), S.veiculos.map((v) => [v.id, `${v.placa} – ${v.tipo}`]));
  opcoes($("#f-cond"), S.condutores.map((c) => [c.id, c.nome]));
}
$("#form-veic")?.addEventListener("submit", (e) => {
  e.preventDefault(); const f = e.target;
  salvarCad("veiculos", f, { placa: f.placa.value.toUpperCase().replace(/[^A-Z0-9]/g, ""), tipo: f.tipo.value, marca: f.marca.value || null,
    modelo: f.modelo.value || null, setor: f.setor.value || null, combustivel_padrao: f.combustivel_padrao.value || null, ativo: f.ativo.checked });
});
$("#form-cond")?.addEventListener("submit", (e) => {
  e.preventDefault(); const f = e.target; salvarCad("condutores", f, { nome: f.nome.value.trim(), ativo: f.ativo.checked });
});
$("#veic-limpar")?.addEventListener("click", () => { $("#form-veic").reset(); $("#form-veic").id.value = ""; });
$("#cond-limpar")?.addEventListener("click", () => { $("#form-cond").reset(); $("#form-cond").id.value = ""; });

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
