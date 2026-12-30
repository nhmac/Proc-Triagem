// Testes da lógica do Proc-Triagem: node testes/testar.js (na raiz do repositório)
// Extrai o <script id="logica"> do web/triagem.html, corre-o e confere:
//   - os casos do anexo do CLAUDE.md (nome da pasta de produto -> processo)
//   - pastas de encomenda (todos os formatos) e orderId
//   - regras B1-B9
//   - subprocessos
//   - encomendas sem pasta de produto: produto pela etiqueta PDF ou pelo nome da imagem
//   - gruposPesquisa (tamanho, nº de ids, ordem, asteriscos)
// Pára ao primeiro caso errado, com código de saída 1.
// Também corre com o gjs (gjs -m não é preciso: gjs testes/testar.js), para PCs sem Node.

/* global require, process, __dirname, imports */
const emNode = typeof process !== "undefined" && process.versions && process.versions.node;
const raiz = emNode
  ? require("path").join(__dirname, "..")
  : imports.gi.GLib.path_get_dirname(imports.gi.GLib.path_get_dirname(
    imports.gi.GLib.canonicalize_filename(imports.system.programPath ?? imports.system.programInvocationName, null)));
const ler = rel => emNode
  ? require("fs").readFileSync(require("path").join(raiz, rel), "utf8")
  : new TextDecoder().decode(imports.gi.GLib.file_get_contents(`${raiz}/${rel}`)[1]);
const sair = codigo => (emNode ? process.exit(codigo) : imports.system.exit(codigo));

function falhar(msg) {
  console.log(`FALHOU: ${msg}`);
  sair(1);
}

// ---------------------------------------------------------------- carregar a lógica
const html = ler("web/triagem.html");
const m = html.match(/<script id="logica">([\s\S]*?)<\/script>/);
if (!m) falhar('não encontrei o <script id="logica"> no web/triagem.html');
const Logica = new Function(`${m[1]}\nreturn Logica;`)();

// ---------------------------------------------------------------- casos do anexo
const claude = ler("CLAUDE.md");
const anexo = claude.split(/^## Anexo/m)[1];
if (!anexo) falhar('não encontrei a secção "## Anexo" no CLAUDE.md');
const casos = anexo.split("\n")
  .map(l => l.match(/^\|\s*(.+?)\s*\|\s*([A-Z]+)\s*\|\s*$/))
  .filter(Boolean)
  .map(([, pasta, processo]) => {
    // "<nº>_<id> :: Categoria › Produto" para as regras que dependem da pasta da encomenda (1.7)
    const m = pasta.match(/^(\d+_\d+)\s*::\s*(.+)$/);
    return m ? { enc: m[1], pasta: m[2], processo } : { enc: null, pasta, processo };
  });
if (casos.length < 100) falhar(`só encontrei ${casos.length} casos no anexo`);

for (const c of casos) {
  if (!(c.processo in Logica.PROCESSOS)) falhar(`processo desconhecido no anexo: ${c.processo} (${c.pasta})`);
  const r = Logica.classificar(c.pasta, null, c.enc);
  if (r.processo !== c.processo) {
    falhar(`"${c.enc ? c.enc + " :: " : ""}${c.pasta}" deu ${r.processo}, esperado ${c.processo} (${r.regra})`);
  }
}
console.log(`ok  ${casos.length} casos do anexo`);

// Quantidade e nomes escapados
const q = Logica.classificar("(x23) - Azulejo › Azulejo Português (15x15cm)");
if (q.qtd !== 23 || q.categoria !== "Azulejo" || q.produto !== "Azulejo Português (15x15cm)") {
  falhar(`lerNomeProduto com quantidade: ${JSON.stringify(q)}`);
}
const z = Logica.lerNomeProduto("Canecas #U203a Caneca B#U00e1sica");
if (z.categoria !== "Canecas" || z.produto !== "Caneca Básica") falhar(`nome escapado: ${JSON.stringify(z)}`);
// "pin" não pode apanhar "pinguim"
if (Logica.classificar("Peluches › Pinguim").processo !== "GIFTS") falhar("pinguim caiu na regra do pin");
console.log("ok  quantidade, nomes escapados, pin");

// ---------------------------------------------------------------- pastas de encomenda e orderId
// Formatos vistos (1.1): do software, com "- URGENTE", com "- <produto>" e renomeadas no processo
const pastasOk = {
  "3477501_2057613": "2057613",
  "3479094_2061915": "2061915",
  "3480124_2064550 - URGENTE": "2064550",
  "6531391_1512223 - Caneca Simples Low Cost": "1512223",
  "10124485_10167488 › 1 Boneco": "10167488",
  "10124485_10167488 #U203a 1 Boneco": "10167488",
  "3431834_1942428 -› Almofada (40x40) - Sem Margem": "1942428",
  "3458598_2008032 › Manta Simples 70x105 - URGENTE": "2008032",
  "3478693_2060827 - URGENTE › Manta Polar 90x140": "2060827",
  "3478693_2060827 › 1 Manta Polar 90x140-URGENTE": "2060827",
};
for (const [pasta, esperado] of Object.entries(pastasOk)) {
  if (!Logica.ehPastaEncomenda(pasta)) falhar(`ehPastaEncomenda("${pasta}") deu falso`);
  if (Logica.pareceEncomenda(pasta)) falhar(`pareceEncomenda("${pasta}") deu verdadeiro`);
  if (Logica.orderId(pasta) !== esperado) falhar(`orderId("${pasta}") deu "${Logica.orderId(pasta)}", esperado "${esperado}"`);
}
// Recusadas: as duas primeiras não começam por <nº>_<nº>; as outras começam, e a página avisa
const recusadas = { "abc": false, "Arquivo 2026": false, "3480124-2064550": false,
  "3480124_2064550abc": true, "3479094_2061915_label.pdf": true };
for (const [pasta, avisa] of Object.entries(recusadas)) {
  if (Logica.ehPastaEncomenda(pasta)) falhar(`ehPastaEncomenda("${pasta}") devia ser falso`);
  if (Logica.orderId(pasta) !== "") falhar(`orderId("${pasta}") devia ser vazio`);
  if (Logica.pareceEncomenda(pasta) !== avisa) falhar(`pareceEncomenda("${pasta}") devia ser ${avisa}`);
}
console.log("ok  pastas de encomenda e orderId");

// ---------------------------------------------------------------- regras B1-B9 (almofadas, mantas, bonecos)
const regraB = (pasta, id) => {
  const r = Logica.classificar(pasta);
  if (!r.regra.startsWith(`Regra ${id}:`)) falhar(`"${pasta}" devia cair na ${id}, caiu em: ${r.regra}`);
};
regraB("Almofadas com Margem › Almofada 35x35 - Com Margem", "B1");
regraB("Almofadas Simples › Almofada 45x45 - Sem Margem - Impressão Frente e Verso", "B2");
regraB("Almofadas › Almofada (45x45) - S", "B3");
regraB("Almofadas Polares › Almofada 45x45 Polar", "B4");
regraB("Almofadas frente e verso › Almofada 45x45  - Impressão Frente e Verso", "B5");
regraB("Mantas Simples › Manta Simples 70x105", "B6");
regraB("Dibuñecos › Dibunecos", "B7");
regraB("Almofadas › Almofada 70x40", "B8");
regraB("Almofada Preta › Almofada Preta", "B9");
// "rena" e "sapo" só como palavras: "Serena" não é um peluche
if (Logica.classificar("Peluches › Rena Knut").processo !== "GIFTS") falhar("Rena Knut");
if (Logica.classificar("Canecas › Caneca Serena").regra.includes("peluche")) falhar("«serena» caiu nos peluches");
console.log("ok  regras B1-B9");

// ---------------------------------------------------------------- subprocessos (1.2)
const sub = pasta => Logica.classificar(pasta).sub;
if (sub("Cartões Visita › Cartões de Visita") !== "CARTOES") falhar("Cartões de Visita devia ser OFFSET › CARTOES");
if (sub("(x3) - Cartões Visita › Cartões de Visita") !== "CARTOES") falhar("Cartões de Visita com quantidade");
for (const pasta of ["Ímanes › Íman Quadrado", "Pin › Pin", "Canecas › Caneca Simples", "Dibuñecos › Dibunecos", "Coisa Nova › Sem Regra"]) {
  if (sub(pasta) !== null) falhar(`"${pasta}" não devia ter subprocesso`);
}
for (const [c, sp] of Object.entries(Logica.SUBPROCESSOS)) {
  if (!(sp.processo in Logica.PROCESSOS)) falhar(`subprocesso ${c} aponta para um processo desconhecido`);
}
for (const r of Logica.REGRAS) {
  if (r.sub && (!Logica.SUBPROCESSOS[r.sub] || Logica.SUBPROCESSOS[r.sub].processo !== r.processo)) falhar(`regra «${r.quando}»: subprocesso ${r.sub} inválido`);
}
console.log("ok  subprocessos");

// ---------------------------------------------------------------- encomendas sem pasta de produto (1.3)
// 3480186_2064704/  imagem + etiqueta na própria pasta (quantidade 1)
// 3480186_2064705/x3/  imagem numa pasta com a quantidade; a etiqueta fica na pasta da encomenda
if (Logica.qtdDaPasta("x3") !== 3 || Logica.qtdDaPasta("X 12") !== 12 || Logica.qtdDaPasta("Canecas › Caneca") !== 0) falhar("qtdDaPasta");
if (!Logica.semPastaDeProduto([]) || !Logica.semPastaDeProduto(["x3"]) || Logica.semPastaDeProduto(["Natal › Bola de Natal"])) falhar("semPastaDeProduto");
if (!Logica.ehEtiqueta("3480186_2064704_label.pdf") || !Logica.ehEtiqueta("3480222_2064810.pdf")
  || !Logica.ehEtiqueta("10253052_10356132_processed_label.pdf")
  || Logica.ehEtiqueta("3480186_2064704_bola_natal_cores_0000.jpg") || Logica.ehEtiqueta("outro.pdf")) falhar("ehEtiqueta");
const img = Logica.produtoDaImagem("3480186_2064704", "3480186_2064704_bola_natal_cores_0000.jpg");
if (img !== "bola natal cores") falhar(`produtoDaImagem deu "${img}"`);
if (Logica.produtoDaImagem("3480186_2064704", "3480186_2064704_label.pdf") !== null) falhar("produtoDaImagem aceitou a etiqueta");
if (Logica.produtoDaImagem("3480186_2064704", "COMPLETED") !== null) falhar("produtoDaImagem aceitou o COMPLETED");
if (Logica.produtoDaImagem("3480186_2064704", "9999999_1111111_caneca_0000.jpg") !== null) falhar("produtoDaImagem aceitou a imagem de outra encomenda");
// Texto da etiqueta, como o pdf.js o devolve (uma linha por linha do PDF)
const etiqueta = ["Encomenda 3480186_685081 - (4/4)", "Item Produto Acabamento Qtd", "2064705 Bola de Natal Brilhante 3",
  "› Cor Dourada", "Ficheiros de Natal › Bola de Natal Brilhante", "x3 3480186_2064705..."].join("\n");
const daEtq = Logica.produtosDaEtiqueta(etiqueta);
if (daEtq.join("|") !== "Natal › Bola de Natal Brilhante") falhar(`produtosDaEtiqueta deu ${JSON.stringify(daEtq)}`);
if (Logica.produtosDaEtiqueta("sem linha de ficheiros").length) falhar("produtosDaEtiqueta inventou um produto");
const pe = (...a) => JSON.stringify(Logica.produtosDaEncomenda(...a));
const fich = [{ ficheiro: "3480186_2064705_label.pdf", qtd: 1 }, { ficheiro: "3480186_2064705_bola_natal_cores_0000.jpg", qtd: 3 }];
if (pe("3480186_2064705", ["x3"], daEtq, fich) !== JSON.stringify([{ produto: "(x3) - Natal › Bola de Natal Brilhante", origem: "etiqueta" }])) falhar(`etiqueta: ${pe("3480186_2064705", ["x3"], daEtq, fich)}`);
if (pe("3480186_2064705", ["x3"], [], fich) !== JSON.stringify([{ produto: "(x3) - bola natal cores", origem: "imagem" }])) falhar(`imagem: ${pe("3480186_2064705", ["x3"], [], fich)}`);
if (pe("3480186_2064704", ["Natal › Bola de Natal"], daEtq, fich) !== JSON.stringify([{ produto: "Natal › Bola de Natal", origem: "pasta" }])) falhar("a pasta de produto devia mandar");
for (const n of ["(x3) - Natal › Bola de Natal Brilhante", "bola natal cores"]) {
  if (Logica.classificar(n).processo !== "OFFSET") falhar(`"${n}" devia ser OFFSET`);
}
// Com os dois PDFs, tenta-se primeiro o "_label.pdf"; o "<nº>_<id>.pdf" pode ter só o código de barras
const ord = Logica.ordemEtiquetas([{ ficheiro: "3480222_2064810.pdf" }, { ficheiro: "3480222_2064810_0000.jpg" },
  { ficheiro: "3480222_2064810_label.pdf" }]).map(f => f.ficheiro).join("|");
if (ord !== "3480222_2064810_label.pdf|3480222_2064810.pdf") falhar(`ordemEtiquetas deu ${ord}`);
// PDF só com o código de barras: sem a linha "Ficheiros de", não dá produto (e passa-se ao seguinte / à imagem)
if (Logica.produtosDaEtiqueta("*3480222*\n3480222\n").length) falhar("um PDF só com o código de barras deu um produto");
// Outra loja (1.13.23): "Ficheiros de: <nº>_<id> - <produto>", sem categoria, é o último recurso (depois das imagens)
const etqSemCat = ["Item Produtos Acabamentos Qtd", "Ficheiros de: 6538939_1529321 - Christmas Calendar - 15x20", "1"].join("\n");
const semCat = Logica.produtosDaEtiquetaSemCategoria(etqSemCat);
if (semCat.join("|") !== "Christmas Calendar - 15x20") falhar(`produtosDaEtiquetaSemCategoria deu ${JSON.stringify(semCat)}`);
if (Logica.produtosDaEtiquetaSemCategoria(etiqueta).length) falhar("produtosDaEtiquetaSemCategoria apanhou uma linha com «›»");
if (Logica.produtosDaEtiqueta(etqSemCat).length) falhar("produtosDaEtiqueta apanhou uma linha sem «›»");
if (pe("6538939_1529321", [], [], [], semCat) !== JSON.stringify([{ produto: "Christmas Calendar - 15x20", origem: "etiqueta" }])) falhar(`sem categoria: ${pe("6538939_1529321", [], [], [], semCat)}`);
if (pe("3480186_2064705", ["x3"], [], fich, semCat) !== JSON.stringify([{ produto: "(x3) - bola natal cores", origem: "imagem" }])) falhar("a imagem devia ganhar à etiqueta sem categoria");
const peNome = Logica.produtosDaEncomenda("6537695_1526206 - Capa Fotos Natalícia (x25)", [], [], [], semCat);
if (peNome.length !== 1 || peNome[0].origem !== "encomenda") falhar(`o nome da pasta da encomenda devia ganhar à etiqueta sem categoria: ${JSON.stringify(peNome)}`);
const rc = Logica.classificar(semCat[0]);
if (rc.processo !== "OFFSET" || rc.sub !== "CALENDARIOS") falhar(`"${semCat[0]}" deu ${rc.processo}/${rc.sub}`);
console.log("ok  encomendas sem pasta de produto (etiqueta e imagem)");

// ---------------------------------------------------------------- material da etiqueta (1.6)
// Ornamento de Natal: por norma OMEGA; em Bétula, OFFSET. O pdf.js devolve os rótulos e depois os valores.
const etqMat = mat => ["Item Produtos Acabamentos Qtd", "2943995 ...o - Christmas Gifts - Ornamento de Natal - Bola 10x10cm",
  "Tipo de Material:", "Correção de cor:", mat, "Não", "6", "Ficheiros de: 6537131_1524942 - Ornamento de Navidad - Bola 10x10cm"].join("\n");
if (Logica.materialDaEtiqueta(etqMat("Bétula")) !== "Bétula") falhar(`materialDaEtiqueta deu ${Logica.materialDaEtiqueta(etqMat("Bétula"))}`);
if (Logica.materialDaEtiqueta(etqMat("Pvc")) !== "Pvc") falhar("materialDaEtiqueta (Pvc)");
if (Logica.materialDaEtiqueta("Tipo de Material: Bétula   Não") === null) falhar("materialDaEtiqueta na mesma linha");
if (Logica.materialDaEtiqueta("Item Produtos\nCorreção de cor:\nNão") !== null) falhar("materialDaEtiqueta inventou um material");
const orn = "Christmas Gifts › Ornamento de Natal - Bola 10x10cm";
if (!Logica.precisaMaterial(orn) || !Logica.precisaMaterial("Natal › Ornamento de Natal - Coração")) falhar("precisaMaterial (ornamentos)");
if (Logica.precisaMaterial("Canecas › Caneca Simples") || Logica.precisaMaterial("Christmas Gifts › Bola de Natal")) falhar("precisaMaterial (outros)");
if (Logica.classificar(orn, "Bétula").processo !== "OFFSET") falhar("ornamento em Bétula devia ser OFFSET");
if (Logica.classificar(orn, "Betula").processo !== "OFFSET") falhar("ornamento em Betula (sem acento) devia ser OFFSET");
if (Logica.classificar(orn, "Pvc").processo !== "OMEGA") falhar("ornamento em Pvc devia ser OMEGA");
if (Logica.classificar(orn).processo !== "OMEGA") falhar("ornamento sem material devia ser OMEGA");
if (Logica.classificar("Canecas › Caneca Simples", "Bétula").processo !== "GIFTS") falhar("o material não pode mudar outros produtos");
console.log("ok  material da etiqueta (ornamento em Bétula → OFFSET)");

// ---------------------------------------------------------------- calendários e acabamento da etiqueta (1.10)
// Poster, Parede, Mesa e Bolso: True White ou Sirio Ice White -> OFFSET › CALENDÁRIOS; Gesso -> ESAG.
// Calendário de Madeira -> OMEGA; Christmas Calendar Holder (1.15.1) e a Recarga (1.15.2) -> OMEGA › LEMBRANÇAS.
const etqAc = ac => ["Item Produtos Acabamentos Qtd", "2933416 Produto - Poster - Calendário Poster 30x42",
  "Acabamento:", "Correção de cor:", ac, "Não", "1", "Ficheiros de: 6534871_1519619 - Póster Calendario 30x42"].join("\n");
for (const ac of ["True White", "Sirio Ice White", "Tintoretto Gesso", "Gesso"])
  if (Logica.acabamentoDaEtiqueta(etqAc(ac)) !== ac) falhar(`acabamentoDaEtiqueta (${ac}) deu ${Logica.acabamentoDaEtiqueta(etqAc(ac))}`);
if (Logica.acabamentoDaEtiqueta("Acabamento: Sirio Ice White") !== "Sirio Ice White") falhar("acabamentoDaEtiqueta na mesma linha");
if (Logica.acabamentoDaEtiqueta("Item Produtos Acabamentos Qtd\nCorreção de cor:\nNão") !== null) falhar("acabamentoDaEtiqueta inventou um acabamento (o cabeçalho «Acabamentos» não conta)");
const cal = (nome, ac) => { const r = Logica.classificar(nome, ac === undefined ? null : { acabamento: ac }); return `${r.processo}${r.sub ? "/" + r.sub : ""}`; };
const casosCal = [
  ["Poster › Calendário Poster 30x42", "True White", "OFFSET/CALENDARIOS"],
  ["Poster › Calendário Poster 30x42", "Sirio Ice White", "OFFSET/CALENDARIOS"],
  ["Poster › Calendário Poster 30x42", "Tintoretto Gesso", "ESAG"],
  ["Parede › Calendário Parede 30x42", "Sirio Ice White", "OFFSET/CALENDARIOS"],
  ["Parede › Calendário Parede 21x29", "Tintoretto Gesso", "ESAG"],
  ["Parede › Calendário Parede 21x29", "Gesso", "ESAG"],
  ["Mesa › Calendário Mesa 10x15", "True White", "OFFSET/CALENDARIOS"],
  ["Mesa › Calendário Mesa 10x15", "Tintoretto Gesso", "ESAG"],
  ["Mesa › Calendário Mesa 14x14", "Sirio Ice White", "OFFSET/CALENDARIOS"],
  ["(x2) - Mesa › Calendário Mesa 21x10", "True White", "OFFSET/CALENDARIOS"],
  ["Bolso › Calendário Bolso 5,5x8,5", "True White", "OFFSET/CALENDARIOS"],
  ["Calend#U00e1rio Poster 30x42", "True White", "OFFSET/CALENDARIOS"],
  ["Poster › Calendário Poster 30x42", "Lustre", "DESCONHECIDO"],       // acabamento sem regra: nunca adivinhar
  ["Poster › Calendário Poster 30x42", undefined, "DESCONHECIDO"],      // sem etiqueta
  ["Madeira › Calendário de Madeira 30x30", undefined, "OMEGA"],
  ["Madeira › Calendário de Madeira 30x45", "True White", "OMEGA"],     // o acabamento não muda a madeira
  ["Christmas Calendars › Christmas Calendar Holder - 10x15", undefined, "OMEGA/LEMBRANCAS"],
  ["Christmas Calendars › Christmas Calendar Holder - 10x15 (Nogal)", undefined, "OMEGA/LEMBRANCAS"],
  ["Calendar Holder", undefined, "OMEGA/LEMBRANCAS"],
  ["Christmas Calendars › Christmas Calendar Holder - 10x15 - Recarga", undefined, "OMEGA/LEMBRANCAS"],
  ["Christmas Calendars › Christmas Calendar - 15x20", undefined, "OFFSET/CALENDARIOS"],
  ["Christmas Calendars › Christmas Calendar - 15x20", "Tintoretto Gesso", "OFFSET/CALENDARIOS"], // não depende do acabamento
  ["Calendários › Calendário A4", "True White", "DESCONHECIDO"],        // outro calendário: sem regra
  ["Posters › Poster A4 - Frente", "Gesso", "OFFSET"],                  // o acabamento não muda outros produtos
  // Card Shop nunca segue a regra do acabamento, mesmo em Tintoretto Gesso (decisão do utilizador, 2026-11-17)
  ["Card Shop - Convites › 15x20 (Vertical - Qtd. Min. 8)", "Tintoretto Gesso", "OFFSET/CARTOES"],
  ["Card Shop - Calendários › Calendário Mesa 10x15", "Tintoretto Gesso", "OFFSET/CARTOES"],
  ["Card Shop › Calendário Poster 30x42", "Gesso", "OFFSET/CARTOES"],
];
for (const [nome, ac, esperado] of casosCal) if (cal(nome, ac) !== esperado) falhar(`"${nome}" em ${ac} devia ser ${esperado} (deu ${cal(nome, ac)})`);
if (Logica.campoDaEtiqueta("Poster › Calendário Poster 30x42") !== "acabamento" || Logica.campoDaEtiqueta(orn) !== "material"
  || Logica.campoDaEtiqueta("Canecas › Caneca Simples") !== null || Logica.campoDaEtiqueta("Madeira › Calendário de Madeira 30x30") !== null)
  falhar("campoDaEtiqueta");
if (!Logica.ORDEM.includes("ESAG") || !Logica.PROCESSOS.ESAG || Logica.SUBPROCESSOS.CALENDARIOS.processo !== "OFFSET") falhar("ESAG / CALENDÁRIOS");
// Os "complete.pdf" são os ficheiros de impressão: nunca são lidos como etiqueta
for (const f of ["6534871_1519619_complete.pdf", "complete.pdf", "6534871_1519619-complete.pdf", "6534871_1519619_Complete.pdf"])
  if (Logica.ehEtiqueta(f)) falhar(`ehEtiqueta aceitou ${f}`);
if (Logica.ordemEtiquetas([{ ficheiro: "6534871_1519619_complete.pdf" }, { ficheiro: "6534871_1519619_label.pdf" }]).length !== 1) falhar("ordemEtiquetas com complete.pdf");
if (Logica.produtosDaEncomenda("6534871_1519619", [], [], [{ ficheiro: "6534871_1519619_complete.pdf", qtd: 1 }]).length) falhar("complete.pdf deu um produto");
console.log("ok  calendários (acabamento → OFFSET › CALENDÁRIOS / ESAG; madeira → OMEGA; complete.pdf ignorado)");

// ---------------------------------------------------------------- OMEGA › LEMBRANÇAS (1.15)
// Lote "OMEGA + LEMBRANÇAS" (2026-12-29), já separado pelo utilizador. Todas as molduras são LEMBRANÇAS; nos outros
// decide a impressão da etiqueta (Dibond, Acrílico, PVC, K-Line, K-Mount…): papel fotográfico -> LEMBRANÇAS, Impressão UV -> OMEGA.
const lem = (nome, impressao) => { const r = Logica.classificar(nome, impressao === undefined ? null : { impressao });
  return `${r.processo}${r.sub ? "/" + r.sub : ""}${r.verificar ? " verificar" : ""}`; };
const L = "OMEGA/LEMBRANCAS";
for (const [nome, impressao, esperado] of [
  ...["Moldura Denali › Moldura Denali 10X15", "Moldura Dome › Moldura Dome 15X20", "Moldura Ridge › Moldura Ridge 13 x 18 cm",
    "Moldura Haramukh › Moldura Haramukh 15 x 20 cm", "Moldura Collage › Moldura Collage 50 x 75 cm", "Mont Blanc › Moldura Mont Blanc 10X15",
    "(x2) - Moldura Atlas › Moldura Atlas 13x18", "Moldura Essence #U203a Moldura Essence 20 x 30 cm", "Moldura 3D › Moldura 3D 15 x 15 cm",
    "Moldura Fusion › 20x25", "Moldura Shilla › Moldura Shilla 15 x 10 cm", "Molduras Acrílicas 20mm › 15x20", "Natal › Moldura para Árvore de Natal",
    "Christmas Frame Collection › Christmas Elegance Frame 15x20", "Bloco de Madeira › 10x15"].map(n => [n, undefined, L]),
  ...["Quadro em Madeira › Quadro em Madeira 30x45", "Quadro PVC › Quadro Pvc 20x30", "Quadro em Alumínio › Quadro alumínio 30x45",
    "Quadro em Acrílico › Quadro Acrílico 15 x 20 cm", "Quadro Adesivo › Quadro Adesivo 20x20 (1 Unid)", "Hexágono › Hexágono 30x30",
    "Círculo › Círculo 50x50", "Christmas Products › Christmas Semi Frame 20x15", "Christmas Gifts › Ornamento de Natal - Bola",
    "Sample Kits › Molduras"].map(n => [n, undefined, "OMEGA"]),
  ["Dibond › 20x30", "Fujifilm DP II Velvet", L], ["Dibond › 40x60", "Pearl Metallic", L], ["Dibond › 50x75", "Fujifilm DP II Brilho", L],
  ["Dibond › 50x75", "Impressão UV", "OMEGA"], ["Dibond › Tamanho não Standard", "Impressão UV", "OMEGA"],
  ["Acrílico › 40x50", "Pearl Metallic", L], ["Acrílico › 20x20", "Impressão UV", "OMEGA"],
  ["Shapes › 30x30 - Círculo", "Pearl Metallic", L], ["Shapes › 30x30 - Círculo", "Impressão UV", "OMEGA"],
  ...["PVC › 60x60", "K-Line › Tamanho não Standard", "K-Mount › 30x45", "Madeira Natural › 50x75", "Desk Shapes › Estrela"].flatMap(n =>
    [[n, "Impressão UV", "OMEGA"], [n, "Fujifilm DP II Lustre", L], [n, undefined, "OMEGA verificar"]]),
  ["K-Line › 10x15", "Fujifilm DP II Seda", L], ["Christmas Decor › Christmas Desk Frame Digital 20x20", "Papel Lustre", L],
  ["Wood Edge Panel › 40x60", "Pearl Metallic", L], ["Wood Edge Panel › 40x60", undefined, "OMEGA"],
  // Listas do utilizador (2026-12-29): UV sem a folha o dizer -> OMEGA; LEMBRANÇAS. Com os pares de nomes parecidos.
  ...["Círculo › Círculo 30x30", "Design Clear", "Holy Photo Desk", "Pack ímans", "Lona", "Flexíveis › Lona", "Blueback", "Modern Wall Frame", "Moldura Acrílico 5mm",
    "Molduras Acrílicas 5mm › 15x20", "Moldura Dibond", "Ornamentos", "Pack 4 Velas", "Quadro Acrílico", "Quadro Adesivo", "Quadro Madeira", "Standup Clear",
    "Vela com Copo", "Quadro Alumínio", "Moldura Design Acrílico", "Quadro Collage", "Moldura Design PVC", "Quadro Madeira PVC", "Semi Frame", "Full Standup",
    "Christmas Keychain", "Calendário de Madeira", "Moldura Madeira PVC", "Moldura Design Dibond"].map(n => [n, undefined, "OMEGA"]),
  ...["Hayes", "Hood", "Denali", "Meru", "3D", "Kamet", "Gyala", "Dome", "Quadro Collage", "Estate", "Lhotse", "Makalu", "Gauri", "Pokalde", "Andromeda", "Rustic",
    "PVC Acrílico", "Timeless", "Elbrus", "Whistler", "Kangto", "Ridge", "Nunkun", "Nature", "Apalaches", "Acrílico 20mm", "Collage"].map(n => [`Moldura ${n}`, undefined, L]),
  ...["Tronco", "Standup Passpartout", "Standup Passepartout", "Christmas Classic Frame", "Photo Trail", "Photo Stand", "Photo Holder", "Desk Frame", "Bloco de Madeira",
    "Passpartout C/ Suporte", "Fólio Madeira", "Fólio de Madeira › 10x15", "Suporte 15x20"].map(n => [n, undefined, L]),
  ["Moldura Acrílico 25mm", undefined, L], ["Shapes › 30x30 - Círculo", null, "OMEGA"],
  // Moldura em UV: decide a impressão da folha, sem aviso (1.15.3; a Moldura Fusion 10x15 em UV ia para as LEMBRANÇAS)
  ["Moldura Fusion › 10x15", "Impressão UV", "OMEGA"], ["Moldura Fusion › Moldura Fusion 10x15", "Impressão UV", "OMEGA"], ["Moldura Fusion › 10x15", "Pearl Metallic", L],
  ["Bloco de Madeira › 10x15", "Impressão UV", "OMEGA"], ["Moldura Fusion › 10x15", "Outra coisa", L + " verificar"],
  ["Molduras Acrílicas 20mm › 15x20", "Brilho", L], ["Molduras Acrílicas 20mm › 15x20", "Impressão UV", "OMEGA"],
  // Sem impressão lida, ou com outra: continua OMEGA, mas com aviso (nunca adivinhar)
  ["Dibond › 20x30", undefined, "OMEGA verificar"], ["Shapes › 30x30 - Círculo", "Outra coisa", "OMEGA verificar"],
  // A impressão não muda os produtos dos outros processos, e uma moldura de outro processo ou sem regra não muda
  ["Molduras › Moldura Vintage", undefined, "GIFTS"],
  ["Moldura Cubo › Cubo com Fotos 10x10", undefined, "OFFSET"], ["Moldura Nova › Moldura Nova 10x15", undefined, "DESCONHECIDO"],
  ["Telas › Tela 30x45", "Pearl Metallic", "TELAS"], ["Sample Kits › Papéis", undefined, "DESCONHECIDO"],
]) if (lem(nome, impressao) !== esperado) falhar(`"${nome}" em ${impressao} devia ser ${esperado} (deu ${lem(nome, impressao)})`);
const etqDibond = imp => ["Item   Produtos   Acabamentos   Qtd ", "3000000   Produto - Dibond - 20x30 ", "Tipo de Moldura: ", "Conteúdo/Impressão: ",
  "Opção de Fixação: ", "Correção de cor: ", "Fusion Preto", imp, "Suporte Metálico", "Não", "1 "].join("\n");
for (const imp of ["Fujifilm DP II Velvet", "Impressão UV"])
  if (Logica.impressaoDaEtiqueta(etqDibond(imp)) !== imp) falhar(`impressaoDaEtiqueta deu ${Logica.impressaoDaEtiqueta(etqDibond(imp))}`);
if (Logica.impressaoDaEtiqueta("Formato - Moldura Fusion - 10x15\nTipo de Impressão:\nTipo de Moldura:\nCorreção de cor:\nImpressão UV\nFusion Carvalho\nSim") !== "Impressão UV") falhar("impressaoDaEtiqueta (Moldura Fusion)");
if (Logica.impressaoDaEtiqueta("Tipo de Material:\nTipo de Impressão:\nAcrílico\nPearl Metallic") !== "Pearl Metallic") falhar("impressaoDaEtiqueta (Shapes)");
if (Logica.impressaoDaEtiqueta(etqMat("Pvc")) !== null) falhar("impressaoDaEtiqueta inventou uma impressão");
if (Logica.campoDaEtiqueta("Dibond › 20x30") !== "impressao" || Logica.campoDaEtiqueta("Moldura Atlas › Moldura Atlas 13x18") !== null
  || Logica.campoDaEtiqueta("Quadro PVC › Quadro Pvc 20x30") !== null || Logica.campoDaEtiqueta("Telas › Tela 30x45", "6550000_1500000") !== null
  || Logica.campoDaEtiqueta("Wood Edge Panel › 40x60", "6550000_1500000") !== "impressao" || Logica.campoDaEtiqueta("Quadro PVC › Quadro Pvc 20x30", "3500000_2100000") !== null
  || Logica.campoDaEtiqueta("Molduras Acrílicas 20mm › 15x20", "6550000_1500000") !== "impressao" || Logica.campoDaEtiqueta("Moldura Fusion › 10x15", "6550000_1500000") !== "impressao"
  || Logica.campoDaEtiqueta("Moldura Fusion › 10x15", "3500000_2100000") !== null || Logica.campoDaEtiqueta("K-Line › 40x60", "6550000_1500000") !== "impressao"
  || Logica.campoDaEtiqueta(orn, "6550000_1500000") !== "material") falhar("campoDaEtiqueta (impressão)");
console.log("ok  OMEGA › LEMBRANÇAS (molduras; os outros pela impressão da etiqueta)");

// ---------------------------------------------------------------- Convites / Trifold / Postais Especiais (1.13.16)
// Decisão do utilizador (2026-12-05): são OFFSET › CARTÕES como o resto do Card Shop, mesmo em Gesso (entre a 1.12 e a
// 1.13.15 iam para ESAG pelo "Tipo de Papel"). Já não dependem da etiqueta. O papelDaEtiqueta continua a ler o campo.
const etqConvite = ["Item   Produtos   Acabamentos   Qtd ", "2962723   ... - Card Shop - Convites Especiais - 15x15 (Qtd. Min. 4) ",
  "Tipo de Papel: ", "Design: ", "Correção de cor: ", "Tintoretto Gesso", "Cookie", "Não", "8 "].join("\n");
const etqTrifold = ["Item   Produtos   Acabamentos   Qtd ", "2896527   ...o - Card Shop - Trifold Especiais - 10x15 (Qtd. Min. 2) ",
  "Tipo de Papel: ", "Design: ", "Envelope: ", "Correção de cor: ", "Tintoretto Gesso", "Curve", "Sim", "Não", "20 "].join("\n");
for (const t of [etqConvite, etqTrifold])
  if (Logica.papelDaEtiqueta(t) !== "Tintoretto Gesso") falhar(`papelDaEtiqueta deu ${Logica.papelDaEtiqueta(t)}`);
if (Logica.acabamentoDaEtiqueta(etqConvite) !== null) falhar("acabamentoDaEtiqueta não devia ler o Tipo de Papel");
if (Logica.papelDaEtiqueta(etqAc("True White")) !== null) falhar("papelDaEtiqueta inventou um papel numa etiqueta de calendário");
const esp = (nome, etq) => { const r = Logica.classificar(nome, etq); return `${r.processo}${r.sub ? "/" + r.sub : ""}`; };
const especiais = ["Card Shop - Convites Especiais › 15x15 (Qtd. Min. 4)", "Card Shop - Convites Especiais #U203a 15x15 (Qtd. Min. 4)",
  "Card Shop - Trifold Especiais › 10x15 (Qtd. Min. 2)", "Card Shop - Postais Especiais › 15x20 (Horizontal) (Qtd. Min. 4)",
  "Card Shop - Postais Especiais › 20x10 (Horizontal) (Qtd. Min. 6)"];
const etiquetasEsp = [undefined, null, { papel: "Tintoretto Gesso" }, { papel: "Gesso" }, { papel: "True White" }, { papel: "" },
  { acabamento: "Tintoretto Gesso" }, { papel: "Sirio Ice White", acabamento: "Gesso" }];
for (const nome of especiais) {
  for (const etq of etiquetasEsp) if (esp(nome, etq) !== "OFFSET/CARTOES")
    falhar(`"${nome}" com etiqueta ${JSON.stringify(etq)} devia ser OFFSET/CARTOES (deu ${esp(nome, etq)})`);
  if (Logica.campoDaEtiqueta(nome) !== null) falhar(`campoDaEtiqueta("${nome}") devia ser null: já não depende da etiqueta`);
}
// O resto do Card Shop continua nos CARTÕES e os calendários continuam pelo acabamento
for (const nome of ["Card Shop - Convites › 15x20 (Vertical - Qtd. Min. 8)", "Card Shop - Convites Dípticos › 15x15 Díptico (Qtd. Min. 8)",
  "Card Shop - Trifold › 10x15 (Qtd. Min. 2)", "Card Shop - Postais › 15x20 (Horizontal)", "Convites › Postal 15x20 em True White Matte"])
  if (esp(nome, { papel: "Tintoretto Gesso", acabamento: "Tintoretto Gesso" }) !== "OFFSET/CARTOES") falhar(`"${nome}" devia ser OFFSET/CARTOES`);
if (esp("Poster › Calendário Poster 30x42", { papel: "Tintoretto Gesso" }) !== "DESCONHECIDO") falhar("o papel não pode decidir um calendário");
const etqPostal = ["Item   Produtos   Acabamentos   Qtd ", "2958005   ... - Postais Especiais - 15x20 (Horizontal) (Qtd. Min. 4) ",
  "Tipo de Papel: ", "Design: ", "Correção de cor: ", "Tintoretto Gesso", "Cookie", "Não", "68 "].join("\n");
if (Logica.papelDaEtiqueta(etqPostal) !== "Tintoretto Gesso") falhar(`papelDaEtiqueta (postal) deu ${Logica.papelDaEtiqueta(etqPostal)}`);
console.log("ok  Convites / Trifold / Postais Especiais (sempre OFFSET › CARTÕES, mesmo em Gesso)");

// ---------------------------------------------------------------- álbuns por categoria (1.13)
// A categoria é o nome do produto sem o "FPX", em maiúsculas. Casos do lote "zzOUTROS" (separação manual do
// utilizador, 2026-11-23); o SIGNATURE_INSCRIPTION já vem separado.
const casosAlbum = [
  ["Premium #U203a Big Landscape 40x30 400gr", "BIG LANDSCAPE 40x30 400GR"],
  ["Probook › Big Landscape 40x30 800gr FPX", "BIG LANDSCAPE 40x30 800GR"],
  ["Premium › Big Landscape 40x30 800gr", "BIG LANDSCAPE 40x30 800GR"],
  ["Probook › Big Square 30x30 800gr FPX", "BIG SQUARE 30x30 800GR"],
  ["Premium › Big Square 30x30 400gr", "BIG SQUARE 30x30 400GR"],
  ["Premium › Mid Square 25x25 400gr", "MID SQUARE 25x25 400GR"],
  ["Probook › Mid Square 25x25 800gr FPX", "MID SQUARE 25x25 800GR"],
  ["Premium › Mid Square 25x25 800gr", "MID SQUARE 25x25 800GR"],
  ["Signature Collection Inscription › Signature Inscription 40x30cm", "SIGNATURE_INSCRIPTION"],
  ["Premium › Small Square 20x20 400gr", null],   // categoria que não existe: por confirmar
  ["Premium › Big Landscape 40x30", null],        // sem gramagem: por confirmar
  ["Fotolibro Plus › Mid Square 25x25 400gr FPX", "MID SQUARE 25x25 400GR"],   // 1.13.5
  ["Fotolibro Plus › Big Landscape 40x30 400gr FPX", "BIG LANDSCAPE 40x30 400GR"],   // 1.13.7
  ["Fotolibro Plus › Big Square 30x30 400gr FPX", "BIG SQUARE 30x30 400GR"],         // 1.13.7
  ["Fotolibro Plus › Mid Square 25x25 800gr FPX", null],   // Fotolibro Plus: só os 400gr destes três têm regra
  ["Fotolibro Plus › Big Square 30x30 800gr FPX", null],
  ["Fotolibro Plus › Big Landscape 40x30 800gr FPX", null],
  ["Magazine › Magazine 20x30", "OFFSET"],          // 1.13.10
  ["Magazine #U203a Magazine 20x30", "OFFSET"],
  ["(x2) - Magazine › Magazine 20x30", "OFFSET"],
  ["Magazine › Magazine 15x20", null],              // Magazine: só o 20x30 tem regra
];
for (const [nome, esperado] of casosAlbum) {
  if (!Logica.ehAlbum(nome)) falhar(`"${nome}" devia ser álbum`);
  if (Logica.destinoAlbum(nome) !== esperado) falhar(`"${nome}" devia ir para ${esperado} (deu ${Logica.destinoAlbum(nome)})`);
}
for (const n of ["Canecas › Caneca Simples", "Card Shop - Convites › 15x20 (Vertical - Qtd. Min. 8)", "Horizontais › Landscape 31x23 (Aro 3cm)", "bola natal cores"])
  if (Logica.ehAlbum(n)) falhar(`"${n}" não é álbum`);
const plano = Logica.planoAlbuns([
  { canal: "zzOUTROS", enc: "3482747_2071714", produtos: ["Premium › Mid Square 25x25 400gr"] },
  { canal: "zzOUTROS", enc: "3482459_2071030 - URGENTE", produtos: ["Premium › Mid Square 25x25 400gr"] },
  { canal: "MID SQUARE 25x25 400GR", enc: "3482816_2071965", produtos: ["Premium › Mid Square 25x25 400gr"] },   // já lá
  { canal: "BIG SQUARE 30x30 800GR", enc: "3482840_2072042", produtos: ["Premium › Mid Square 25x25 800gr"] },   // na pasta errada
  { canal: "SIGNATURE_INSCRIPTION", enc: "3482540_2071233", produtos: [] },                                     // automático, sem pasta de produto
  { canal: "zzOUTROS", enc: "3482999_2079999", produtos: ["Premium › Small Square 20x20 400gr"] },              // por confirmar
]);
const resumo = plano.map(p => `${p.destino}|${p.noSitio}|${p.outraCategoria}`).join(" ");
if (resumo !== "MID SQUARE 25x25 400GR|false|false MID SQUARE 25x25 400GR|false|false MID SQUARE 25x25 400GR|true|false "
  + "MID SQUARE 25x25 800GR|false|true SIGNATURE_INSCRIPTION|true|false null|false|false") falhar(`planoAlbuns: ${resumo}`);
if (!Logica.ehEncomendaAlbum({ canal: "SIGNATURE_INSCRIPTION", enc: "3482540_2071233", produtos: [] })) falhar("Signature sem pasta de produto devia ser álbum");
if (Logica.ehEncomendaAlbum({ canal: "PRESENTES_PERSONALIZADOS - AMADOR", enc: "3480186_2064704", produtos: [] })) falhar("encomenda sem produto fora das categorias não é álbum");
if (Logica.ehEncomendaAlbum({ canal: "X", enc: "1_2", produtos: ["Canecas › Caneca Simples"] })) falhar("caneca não é álbum");
const planoMag = Logica.planoAlbuns([
  { canal: "zzOUTROS", enc: "3483000_2080000", produtos: ["Magazine › Magazine 20x30"] },
  { canal: "OFFSET", enc: "3483001_2080001", produtos: ["Magazine › Magazine 20x30"] },   // já lá
]).map(p => `${p.destino}|${p.noSitio}|${p.outraCategoria}`).join(" ");
if (planoMag !== "OFFSET|false|false OFFSET|true|false") falhar(`planoAlbuns (Magazine): ${planoMag}`);
if (Logica.ehPastaCategoriaAlbum("OFFSET")) falhar("OFFSET não é pasta de categoria de álbum");
if (Logica.ehEncomendaAlbum({ canal: "OFFSET", enc: "3483002_2080002", produtos: [] })) falhar("sem produto numa pasta OFFSET não é álbum");
console.log("ok  álbuns por categoria (Premium, Probook FPX e Fotolibro Plus; Signature já separado)");

// ---------------------------------------------------------------- prefixo da encomenda (1.7)
// Íman Quadrado: 1… e 3… -> OFFSET; 6… (outra loja) -> GIFTS (1.11.1; antes OMEGA); outro prefixo ou sem encomenda -> Por confirmar
const iq = "Ímanes › Íman Quadrado";
const porEnc = { "10250365_10351761": "OFFSET", "3480222_2064810": "OFFSET", "6537480_1525722 - Íman Quadrado": "GIFTS",
  "6536897_1524318": "GIFTS", "6539253_1530075 - Íman Quadrado": "GIFTS", "2480000_1000000": "DESCONHECIDO" };
for (const [enc, esperado] of Object.entries(porEnc)) {
  const r = Logica.classificar(iq, null, enc);
  if (r.processo !== esperado) falhar(`Íman Quadrado em ${enc} deu ${r.processo}, esperado ${esperado} (${r.regra})`);
}
if (Logica.classificar(iq).processo !== "DESCONHECIDO") falhar("Íman Quadrado sem encomenda devia ficar Por confirmar");
if (Logica.classificar("(x2) - " + iq, null, "6537480_1525722").processo !== "GIFTS") falhar("Íman Quadrado com quantidade");
for (const [n, e] of [["Ímanes › Ímanes Vintage", "OFFSET"], ["Ímanes › Pack de ímanes", "OMEGA"], ["Christmas Gifts › Imans Fotográficos - 6x8cm", "OFFSET"]]) {
  if (Logica.classificar(n, null, "6537480_1525722").processo !== e) falhar(`${n} numa encomenda 6… devia ser ${e}`);
}
// Especiais das encomendas Express com a pasta só com o formato (1.13.26): 6… -> OFFSET › CARTÕES
const soFormato = (pastaEnc, subpastas = []) => {
  const [p] = Logica.produtosDaEncomenda(pastaEnc, subpastas);
  const r = Logica.classificar(p.produto, null, pastaEnc);
  return `${r.processo}${r.sub ? "/" + r.sub : ""}`;
};
for (const [pastaEnc, esperado, subpastas] of [
  ["6540773_1534640 - 20x10 (Horizontal) (Ctd. Min. 6)", "OFFSET/CARTOES"],
  ["6540923_1535046 - 15x15 (Ctd. Min. 4)", "OFFSET/CARTOES"],
  ["6540923_1535046 - 15x15 (Ctd. Min. 4)", "OFFSET/CARTOES", ["x3"]],
  ["6540923_1535046 - 10x15 (Qtd. Min. 2) - URGENTE", "OFFSET/CARTOES"],
  ["3480186_2064704 - 15x15 (Ctd. Min. 4)", "DESCONHECIDO"],           // só as Express
  ["6540923_1535046 - 15x15 (Horizontal)", "DESCONHECIDO"],            // sem a quantidade mínima: nunca adivinhar
  ["6540923_1535046 - Coisa 15x15 (Ctd. Min. 4)", "DESCONHECIDO"],
  ["6540923_1535046", "DESCONHECIDO", ["Convites › 10x15 (Qtd. Min. 2)"]],
]) {
  const deu = soFormato(pastaEnc, subpastas);
  if (deu !== esperado) falhar(`"${pastaEnc}" devia ser ${esperado} (deu ${deu})`);
}
console.log("ok  prefixo da encomenda (Íman Quadrado; Express só com o formato)");

// ---------------------------------------------------------------- produto pelo nome da pasta da encomenda (1.9)
const pn = Logica.produtoDoNomeDaEncomenda;
if (pn("6537695_1526206 - Capa Fotos Natalícia (x25)") !== "Capa Fotos Natalícia (x25)") falhar(`produtoDoNomeDaEncomenda deu ${pn("6537695_1526206 - Capa Fotos Natalícia (x25)")}`);
if (pn("3480124_2064550 - URGENTE") !== null || pn("3477501_2057613") !== null || pn("6537976_1526863 - 100x150") !== null) falhar("produtoDoNomeDaEncomenda inventou um produto");
const capa = Logica.produtosDaEncomenda("6537695_1526206 - Capa Fotos Natalícia (x25)", [], [], [{ ficheiro: "6537695_1526206_label.pdf", qtd: 1 }]);
if (JSON.stringify(capa) !== JSON.stringify([{ produto: "Capa Fotos Natalícia (x25)", origem: "encomenda" }])) falhar(`produtosDaEncomenda (nome da pasta): ${JSON.stringify(capa)}`);
if (Logica.classificar("Capa Fotos Natalícia (x25)").processo !== "OFFSET") falhar("Capa Fotos Natalícia devia ser OFFSET");
// A pasta de produto e a etiqueta continuam a mandar
if (Logica.produtosDaEncomenda("6537695_1526206 - Capa Fotos", ["Natal › Capa Fotos Natalícia Person. 15x20 (x25)"])[0].origem !== "pasta") falhar("a pasta de produto devia mandar");
if (Logica.produtosDaEncomenda("6537695_1526206 - Capa Fotos", [], ["Natal › Bola de Natal"])[0].origem !== "etiqueta") falhar("a etiqueta devia mandar");
// Subprocesso CARTÕES (pasta "OFFSET - SUB CATEGORIA CARTÕES") e o resto do OFFSET
for (const n of ["Card Shop - Convites › 15x20 (Vertical - Qtd. Min. 8)",
  "Christmas Cards › Christmas Cover Premium", "Convites › Postal 15x20 em True White Matte", "Postais › Postal 10x15 em True White Matte",
  "Cartões › Cartão 10 x 15 cm", "Cartões Visita › Cartões de Visita", "Vouchers Marketing › Voucher Marketing",
  "Vouchers Marketing #U203a Voucher Marketing"]) {
  const r = Logica.classificar(n);
  if (r.processo !== "OFFSET" || r.sub !== "CARTOES") falhar(`"${n}" devia ser OFFSET › CARTÕES (deu ${r.processo} ${r.sub})`);
}
for (const n of ["Sticker › Sticker - Circulo 5x5", "Capas Para Fotografia › 22x32 (Photo 20x30)", "Natal › Christmas Pop Cover - 15x20", "Posters › Poster A4 - Frente"]) {
  const r = Logica.classificar(n);
  if (r.processo !== "OFFSET" || r.sub) falhar(`"${n}" devia ser OFFSET sem subprocesso (deu ${r.processo} ${r.sub})`);
}
if (Logica.classificar("Shapes › 30x30 - Círculo").processo !== "OMEGA" || Logica.classificar("Círculo › Círculo 50x50").processo !== "OMEGA") falhar("Círculo (Shapes) devia continuar OMEGA");
console.log("ok  1.9: nome da pasta da encomenda, CARTÕES e OFFSET novos");

// ---------------------------------------------------------------- gruposPesquisa
for (const total of [0, 1, 2, 22, 23, 24, 50, 271, 1000]) {
  const lista = Array.from({ length: total }, (_, i) => String(2000000 + i * 37));
  const grupos = Logica.gruposPesquisa(lista);
  const juntos = [];
  for (const g of grupos) {
    if (g.texto.length > Logica.LIMITE_PESQUISA) falhar(`grupo com ${g.texto.length} caracteres (${total} ids)`);
    if (g.ids.length > Logica.MAX_IDS_GRUPO) falhar(`grupo com ${g.ids.length} ids (${total} ids)`);
    if (!g.ids.length) falhar(`grupo vazio (${total} ids)`);
    if (g.texto !== g.ids.map(id => `*${id}*`).join(" OR ")) falhar(`texto do grupo sem asteriscos: ${g.texto}`);
    juntos.push(...g.ids);
  }
  if (juntos.join(",") !== lista.join(",")) falhar(`gruposPesquisa mudou a ordem ou perdeu ids (${total} ids)`);
}
// O exemplo testado pelo utilizador no Explorador
const ex = Logica.gruposPesquisa(["2057529", "2057613"]);
if (ex.length !== 1 || ex[0].texto !== "*2057529* OR *2057613*") falhar(`exemplo: ${JSON.stringify(ex)}`);
// Ids compridos: o limite de caracteres manda antes dos 23
const longos = Logica.gruposPesquisa(Array.from({ length: 40 }, (_, i) => String(10 ** 14 + i)));
if (longos.some(g => g.texto.length > Logica.LIMITE_PESQUISA)) falhar("ids compridos passam dos 400 caracteres");
console.log("ok  gruposPesquisa");

// ---------------------------------------------------------------- pesquisaCompleta ("Copiar nºs", 1.13.13)
// O botão "Copiar nºs" copia a pesquisa de todos os grupos junta numa só linha, sem repetidos.
for (const total of [0, 1, 23, 24, 73, 271]) {
  const lista = Array.from({ length: total }, (_, i) => String(1548445 + i));
  const tudo = Logica.pesquisaCompleta(lista);
  const grupos = Logica.gruposPesquisa(lista).map(g => g.texto).join(" OR ");
  if (tudo !== grupos) falhar(`pesquisaCompleta diferente dos grupos juntos (${total} ids)`);
  if (tudo.includes("\n")) falhar("pesquisaCompleta com mudanças de linha");
}
// Caso real de 04/12 (OMEGA): pastas com texto depois do número, ids repetidos
const pastasReais = ["10265048_10376672", "3488916_2090027", "6545272_1548445 - Ornamento de Natal - NATAL",
  "6545464_1549155 - Ímãs de Natal - NATAL", "6545272_1548445 - Ornamento de Natal - NATAL"];
const real = Logica.pesquisaCompleta(pastasReais.map(p => Logica.orderId(p)));
if (real !== "*10376672* OR *2090027* OR *1548445* OR *1549155*") falhar(`pesquisaCompleta (caso real): ${real}`);
console.log("ok  pesquisaCompleta (Copiar nºs)");

// ---------------------------------------------------------------- partesWindows11 ("Copiar nºs", 1.13.14)
// Limite testado no Windows 11 (2026-11-17): 958 caracteres encontraram tudo. Partes equilibradas, pela ordem.
if (Logica.LIMITE_PESQUISA_W11 !== 958) falhar(`LIMITE_PESQUISA_W11 = ${Logica.LIMITE_PESQUISA_W11}`);
for (const total of [0, 1, 23, 74, 75, 76, 150, 271, 1000]) {
  for (const base of [1548445, 10376672]) {
    const lista = Array.from({ length: total }, (_, i) => String(base + i));
    const partes = Logica.partesWindows11(lista);
    const minimo = Logica.gruposPesquisa(lista, 958, Infinity).length;
    if (partes.length !== minimo) falhar(`partesWindows11: ${partes.length} partes, mínimo ${minimo} (${total} ids)`);
    const juntos = [];
    for (const p of partes) {
      if (p.texto.length > 958) falhar(`parte com ${p.texto.length} caracteres (${total} ids)`);
      if (p.texto !== p.ids.map(id => `*${id}*`).join(" OR ")) falhar("texto da parte sem asteriscos");
      juntos.push(...p.ids);
    }
    if (juntos.join(",") !== lista.join(",")) falhar(`partesWindows11 mudou a ordem ou perdeu ids (${total} ids)`);
    const tamanhos = partes.map(p => p.ids.length);
    if (tamanhos.length && Math.max(...tamanhos) - Math.min(...tamanhos) > 1) falhar(`partes desequilibradas: ${tamanhos}`);
  }
}
// 74 IDs de 7 algarismos (como o teste de 17/11) cabem numa só; repetidos contam uma vez
const sete74 = Array.from({ length: 74 }, (_, i) => String(1548445 + i));
if (Logica.partesWindows11(sete74).length !== 1) falhar("74 IDs de 7 algarismos deviam caber numa só pesquisa");
if (Logica.partesWindows11([...sete74, ...sete74]).length !== 1) falhar("os repetidos contam duas vezes");
console.log("ok  partesWindows11 (Copiar nºs no Windows 11)");

// ---------------------------------------------------------------- só leitura (decisão do utilizador, 1.4)
// A app nunca pode alterar, mover, renomear ou apagar ficheiros ou pastas, nem enviar nada para fora.
const proibidos = [/createWritable/, /removeEntry/, /\.move\s*\(/, /readwrite/, /showSaveFilePicker/,
  /requestPermission/, /\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /getFileHandle\([^)]*create/,
  /getDirectoryHandle\([^)]*create/];
for (const re of proibidos) if (re.test(html)) falhar(`o web/triagem.html usa ${re}: a app tem de ser só de leitura`);
if (!/showDirectoryPicker\(\{[^}]*mode: "read"/.test(html)) falhar('o showDirectoryPicker tem de ser chamado com mode: "read"');
console.log("ok  só leitura (nada de escrever, apagar, mover ou enviar)");

console.log("Todos os testes passaram.");
