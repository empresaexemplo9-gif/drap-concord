import { expect, test, type Page } from "@playwright/test";

// E2E dos fluxos da evolução: séries, lista de espera, financeiro, assistente,
// permissões da equipe, senha, admin, comparação e calendário.
// Requer banco com dados de demonstração (npm run db:seed:demo) e build.

const PASSWORD = "concord123";
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/entrar"));
}

const logout = (page: Page) => page.context().clearCookies();

/** "yyyy-MM-ddTHH:mm" no fuso de São Paulo, deslocado em dias. */
function localInput(daysFromNow: number, hour: number, minute = 0) {
  const d = new Date(Date.now() + daysFromNow * 86_400_000);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
  return `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Profissional agenda por encaixe para um cliente novo e devolve o id do atendimento. */
async function encaixe(page: Page, clientName: string, when: string) {
  await page.goto("/app/agendar");
  await page.locator('a[href^="/app/agendar?servico="]').first().click();
  await page.locator("#clientId").selectOption("novo");
  await page.getByLabel("Nome", { exact: true }).fill(clientName);
  await page.getByText("Encaixar em outro horário").click();
  await page.getByLabel("Data e hora").fill(when);
}

/** Cliente novo agenda direto (sem triagem) com o professor de tênis, que não tem formulário prévio. */
async function clienteAgenda(page: Page, name: string, email: string, slotIndex: number) {
  await page.goto("/p/rafael-souza/agendar?direto=1");
  await page.locator('a[href*="servico="]').first().click();
  await page.locator('label:has(input[name="horario"])').nth(slotIndex).click();
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("Nome completo").fill(name);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Celular / WhatsApp").fill("(11) 98888-0000");
  await page.getByLabel("Crie uma senha").fill(PASSWORD);
  await page.getByRole("checkbox", { name: /Autorizo/ }).check();
  await page.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/agendado/);
}

test("série recorrente: cria as datas, mostra o histórico e cancela dali em diante", async ({ page }) => {
  const name = `Aluno Série ${uid()}`;
  await login(page, "juliana@concord.dev");
  // Madrugada, bem à frente: fora de qualquer outro atendimento dos testes.
  await encaixe(page, name, localInput(40 + Math.floor(Math.random() * 20), 4, 30));
  await page.getByText("Repetir (série recorrente)").click();
  await page.getByLabel("Frequência").selectOption("WEEKLY");
  await page.getByLabel("Quantas vezes").fill("3");
  await page.getByRole("button", { name: "Confirmar agendamento" }).click();

  await expect(page.getByText("Série criada: 3 datas marcadas")).toBeVisible();
  await expect(page.getByText("Série recorrente", { exact: true })).toBeVisible();
  await expect(page.getByText("+2 datas futuras")).toBeVisible();
  const history = page.locator("div", { has: page.getByRole("heading", { name: "Histórico" }) }).last();
  await expect(history.getByText("Série recorrente criada")).toBeVisible();

  await page.getByText("Cancelar atendimento").click();
  await page.getByRole("button", { name: "Cancelar este e os 2 seguintes da série" }).click();
  await expect(page.getByText(/os seguintes da série foram cancelados/)).toBeVisible();
  await expect(page.locator("main").getByText("Cancelado pelo profissional").first()).toBeVisible();

  // As três datas aparecem canceladas na ficha.
  await page.goto("/app/clientes?q=" + encodeURIComponent(name));
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByText("Cancelado pelo profissional")).toHaveCount(3);
});

test("financeiro: atendimento realizado vira conta a receber, recebimento, despesa e exportação", async ({ page }) => {
  const name = `Cliente Fin ${uid()}`;
  await login(page, "carlos@concord.dev");
  await encaixe(page, name, localInput(-1, 5 + Math.floor(Math.random() * 2), Math.floor(Math.random() * 59)));
  await page.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(page.getByText("Agendamento criado")).toBeVisible();
  await page.getByRole("button", { name: "Realizado" }).click();
  await expect(page.locator("main").getByText("Realizado", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Em aberto \(R\$/ })).toBeVisible();

  await page.goto("/app/financeiro");
  await expect(page.getByText("Registro administrativo.")).toBeVisible();
  const row = page.locator("li", { hasText: name });
  await expect(row.getByText("Em atraso")).toBeVisible(); // venceu ontem
  await row.getByLabel(/Forma de recebimento/).selectOption("PIX");
  await row.getByRole("button", { name: "Registrar recebimento" }).click();
  await expect(page.getByText("Recebimento registrado.")).toBeVisible();
  await expect(page.locator("li", { hasText: name })).toHaveCount(0);

  await page.getByRole("tab", { name: "Recebidas e canceladas" }).click();
  await expect(page.locator("li", { hasText: name }).getByText("Recebido", { exact: true })).toBeVisible();
  await expect(page.locator("li", { hasText: name })).toContainText("(PIX)");

  const expense = `Aluguel ${uid()}`;
  await page.getByLabel("Descrição").last().fill(expense);
  await page.getByLabel("Valor (R$)").last().fill("1.250,50");
  await page.getByRole("button", { name: "Registrar despesa" }).click();
  await expect(page.getByText("Despesa registrada.")).toBeVisible();
  await expect(page.locator("li", { hasText: expense })).toContainText("1.250,50");

  const csv = await (await page.request.get("/api/financeiro/exportar")).text();
  expect(csv).toContain(name);
  expect(csv).toContain("Recebido");
  expect(csv).toContain(expense);
  expect(csv).toContain("-1250,50");
});

test("lista de espera: cliente entra pela página pública e é avisado quando o profissional cancela um horário", async ({ browser }) => {
  const waiter = `Espera ${uid()}`;
  const holder = `Titular ${uid()}`;
  const ctxClient = await browser.newContext();
  const client = await ctxClient.newPage();

  // Cliente cria a conta e entra na lista de espera do professor.
  await client.goto("/cadastro/cliente");
  await client.getByLabel("Seu nome").fill(waiter);
  await client.getByLabel("E-mail").fill(`espera-${uid()}@teste.dev`);
  await client.getByLabel("Celular (WhatsApp)").fill("(11) 97777-0000");
  await client.getByLabel("Senha").fill(PASSWORD);
  await client.getByRole("checkbox").check();
  await client.getByRole("button", { name: "Criar minha conta" }).click();
  await expect(client).toHaveURL(/\/minha-conta/, { timeout: 15_000 });
  await client.goto("/p/rafael-souza/agendar?direto=1");
  await client.locator('a[href*="servico="]').first().click();
  await client.getByText("Não achou um horário bom? Entre na lista de espera").click();
  await client.getByRole("button", { name: "Entrar na lista de espera" }).click();
  await expect(client.getByText(/Você está na lista de espera/)).toBeVisible();
  await expect(client.getByRole("heading", { name: "Lista de espera" })).toBeVisible();

  // Profissional vê o pedido, ocupa um horário com outra pessoa e depois cancela.
  const ctxPro = await browser.newContext();
  const pro = await ctxPro.newPage();
  await login(pro, "rafael@concord.dev");
  await pro.goto("/app/lista-de-espera");
  await expect(pro.locator("li", { hasText: waiter }).getByText("Aguardando")).toBeVisible();

  await pro.goto("/app/agendar");
  await pro.locator('a[href^="/app/agendar?servico="]').first().click();
  await pro.locator("#clientId").selectOption("novo");
  await pro.getByLabel("Nome", { exact: true }).fill(holder);
  await pro.locator('label:has(input[name="start"])').filter({ hasNot: pro.locator("span.text-muted") }).nth(12).click();
  await pro.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(pro.getByText("Agendamento criado")).toBeVisible();
  await pro.getByText("Cancelar atendimento").click();
  await pro.getByLabel(/Motivo/).fill("Teste da lista de espera");
  await pro.getByRole("button", { name: "Cancelar este atendimento" }).click();
  await expect(pro.locator("main").getByText("Cancelado pelo profissional").first()).toBeVisible();
  await pro.goto("/app/lista-de-espera");
  await expect(pro.locator("li", { hasText: waiter }).getByText(/Avisado/)).toBeVisible();

  // O cliente recebe o aviso com o link para agendar aquele horário.
  await client.goto("/minha-conta");
  const notice = client.getByRole("link", { name: /Abriu um horário/ });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("garante quem agendar primeiro");
  await notice.click();
  await expect(client).toHaveURL(/horario=/);
  await expect(client.getByRole("button", { name: "Confirmar agendamento" })).toBeVisible();
  await client.getByRole("checkbox", { name: /Autorizo/ }).check();
  await client.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(client).toHaveURL(/\/agendado/);
  // Agendou: sai da fila.
  await pro.goto("/app/lista-de-espera");
  await expect(pro.locator("ol li", { hasText: waiter })).toHaveCount(0);
  await ctxClient.close();
  await ctxPro.close();
});

test("cliente: adiciona ao calendário, cancela com confirmação e avalia uma única vez @mobile", async ({ page }) => {
  const name = `Cliente Portal ${uid()}`;
  const email = `portal-${uid()}@teste.dev`;
  await clienteAgenda(page, name, email, 30);
  await page.goto("/minha-conta");
  const href = await page.getByRole("link", { name: "Adicionar ao meu calendário" }).getAttribute("href");
  const ics = await (await page.request.get(href!)).text();
  expect(ics).toContain("BEGIN:VCALENDAR");
  expect(ics).toContain("Rafael Souza");

  // Sem estouro horizontal no celular.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.getByRole("link", { name: "Cancelar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cancelar este agendamento?" })).toBeVisible();
  await page.getByLabel(/Motivo/).fill("Imprevisto");
  await page.getByRole("button", { name: "Sim, cancelar" }).click();
  await expect(page.getByText("Cancelado. O profissional foi avisado.")).toBeVisible();

  // Outro atendimento, que o profissional marca como realizado, para avaliar.
  await logout(page);
  await login(page, "rafael@concord.dev");
  await page.goto("/app/clientes?q=" + encodeURIComponent(name));
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByText("Cancelado pelo cliente")).toBeVisible();
  await page.getByRole("link", { name: "Agendar", exact: true }).click();
  await page.locator('a[href^="/app/agendar?servico="]').first().click();
  await page.getByText("Encaixar em outro horário").click();
  await page.getByLabel("Data e hora").fill(localInput(-2, 5, Math.floor(Math.random() * 59)));
  await page.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(page.getByText("Agendamento criado")).toBeVisible();
  await page.getByRole("button", { name: "Realizado" }).click();
  await expect(page.locator("main").getByText("Realizado", { exact: true }).first()).toBeVisible();

  await logout(page);
  await login(page, email);
  await page.getByRole("link", { name: "Avaliar" }).click();
  await page.getByLabel(/Comentário/).fill("Aula excelente");
  await page.getByRole("button", { name: "Enviar avaliação" }).click();
  await expect(page.getByText(/Obrigado pela avaliação/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Avaliar" })).toHaveCount(0);
  await expect(page.getByText("Avaliado")).toBeVisible();
});

test("assistente e acompanhamentos: indicadores reais, tarefa criada na ficha e concluída @mobile", async ({ page }) => {
  await login(page, "ana@concord.dev");
  await page.goto("/app/assistente");
  await expect(page.getByRole("heading", { name: "Assistente da agenda" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ocupação da agenda" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Onde você perde atendimentos" })).toBeVisible();
  await expect(page.getByText(/não envia nada a serviços externos de inteligência artificial/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  const name = `Paciente Tarefa ${uid()}`;
  await page.goto("/app/clientes/novo");
  await page.getByLabel("Nome", { exact: false }).first().fill(name);
  await page.getByRole("button", { name: /Salvar|Cadastrar/ }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const task = `Ligar para remarcar ${uid()}`;
  await page.getByLabel("Novo acompanhamento").fill(task);
  await page.getByRole("button", { name: "Adicionar" }).click();
  await expect(page.getByText("Acompanhamento criado.")).toBeVisible();

  // Aparece na tela Hoje e no filtro de pendências.
  await page.goto("/app");
  await expect(page.getByText(task)).toBeVisible();
  await page.goto("/app/clientes?filtro=pendencias");
  await expect(page.getByRole("link", { name: new RegExp(name) })).toContainText("1 pendência");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "Concluir" }).click();
  await expect(page.getByText("Feito")).toBeVisible();
  await page.goto("/app");
  await expect(page.getByText(task)).toHaveCount(0);
});

test("permissões da equipe: recepção não vê financeiro nem regras; financeiro não agenda", async ({ page }) => {
  await login(page, "admin@concord.dev");
  await page.goto("/admin/ver-como");
  await page.getByRole("group", { name: "Ana Ribeiro" }).getByRole("button", { name: "Recepção" }).click();
  await expect(page).toHaveURL(/\/app$/);
  const menu = page.getByRole("navigation", { name: "Menu principal" });
  await expect(menu.getByRole("link", { name: "Agenda" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Lista de espera" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Financeiro" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Regras" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Assistente" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Minha marca" })).toHaveCount(0);
  await expect(page.getByText("Equipe · Recepção")).toBeVisible();
  // Ir direto pela URL também é barrado no servidor.
  for (const path of ["/app/financeiro", "/app/regras", "/app/assistente", "/app/servicos"]) {
    await page.goto(path);
    await expect(page.getByText("Seu papel na equipe não permite essa ação.")).toBeVisible();
  }
  expect((await page.request.get("/api/financeiro/exportar")).status()).toBe(403);
  await page.getByRole("button", { name: "Voltar ao admin" }).click();

  await page.getByRole("group", { name: "Ana Ribeiro" }).getByRole("button", { name: "Financeiro" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(menu.getByRole("link", { name: "Financeiro" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Relatórios" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Lista de espera" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "+ Novo agendamento" })).toHaveCount(0);
  await page.goto("/app/agendar");
  await expect(page.getByText("Seu papel na equipe não permite essa ação.")).toBeVisible();
  await page.goto("/app/financeiro");
  await expect(page.getByRole("heading", { name: "Financeiro", level: 1 })).toBeVisible();
  // Financeiro vê o atendimento, mas não muda o status nem escreve o registro.
  await page.goto("/app/agenda?ver=lista");
  if (!(await page.locator('a[href^="/app/atendimentos/"]').count())) await page.getByRole("link", { name: "Próxima semana" }).click();
  await page.locator('a[href^="/app/atendimentos/"]').first().click();
  await expect(page.getByRole("heading", { name: "Atualizar status" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Histórico" })).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao admin" }).click();
});

test("senha: troca de senha derruba o outro aparelho e a senha antiga deixa de entrar", async ({ browser }) => {
  const email = `senha-${uid()}@teste.dev`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  await a.goto("/cadastro/cliente");
  await a.getByLabel("Seu nome").fill("Troca Senha");
  await a.getByLabel("E-mail").fill(email);
  await a.getByLabel("Celular (WhatsApp)").fill("(11) 96666-0000");
  await a.getByLabel("Senha").fill(PASSWORD);
  await a.getByRole("checkbox").check();
  await a.getByRole("button", { name: "Criar minha conta" }).click();
  await expect(a).toHaveURL(/\/minha-conta/, { timeout: 15_000 });

  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await login(b, email);

  await a.goto("/minha-conta/dados");
  await a.getByLabel("Senha atual").fill("senha-errada");
  await a.getByLabel("Nova senha", { exact: true }).fill("nova senha segura 9");
  await a.getByLabel("Repita a nova senha").fill("nova senha segura 9");
  await a.getByRole("button", { name: "Trocar senha" }).click();
  await expect(a.getByText("A senha atual não confere.")).toBeVisible();
  await a.getByLabel("Senha atual").fill(PASSWORD);
  await a.getByLabel("Nova senha", { exact: true }).fill("nova senha segura 9");
  await a.getByLabel("Repita a nova senha").fill("nova senha segura 9");
  await a.getByRole("button", { name: "Trocar senha" }).click();
  await expect(a.getByText("Senha alterada.")).toBeVisible();

  // O outro aparelho caiu; a senha antiga não entra mais; a nova entra.
  await b.goto("/minha-conta");
  await expect(b).toHaveURL(/\/entrar/);
  await b.getByLabel("E-mail").fill(email);
  await b.getByLabel("Senha").fill(PASSWORD);
  await b.getByRole("button", { name: "Entrar" }).click();
  await expect(b.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await login(b, email, "nova senha segura 9");
  await expect(b).toHaveURL(/\/minha-conta/);

  await ctxA.close();
  await ctxB.close();
});

test("admin: visão geral, link de nova senha, suspensão de conta, auditoria e integrações", async ({ browser }) => {
  const email = `admin-alvo-${uid()}@teste.dev`;
  const ctxUser = await browser.newContext();
  const user = await ctxUser.newPage();
  await user.goto("/cadastro/cliente");
  await user.getByLabel("Seu nome").fill("Alvo Admin");
  await user.getByLabel("E-mail").fill(email);
  await user.getByLabel("Celular (WhatsApp)").fill("(11) 95555-0000");
  await user.getByLabel("Senha").fill(PASSWORD);
  await user.getByRole("checkbox").check();
  await user.getByRole("button", { name: "Criar minha conta" }).click();
  await expect(user).toHaveURL(/\/minha-conta/, { timeout: 15_000 });

  const ctxAdmin = await browser.newContext();
  const admin = await ctxAdmin.newPage();
  await login(admin, "admin@concord.dev");
  await admin.goto("/admin");
  await expect(admin.getByRole("heading", { name: "Visão geral" })).toBeVisible();
  await expect(admin.getByText("Profissionais por profissão")).toBeVisible();

  await admin.goto("/admin/integracoes");
  const mail = admin.locator("div", { has: admin.getByRole("heading", { name: "E-mail transacional (Resend)" }) }).last();
  await expect(mail.getByText("Inativa")).toBeVisible();
  const pay = admin.locator("div", { has: admin.getByRole("heading", { name: "Pagamentos (PIX/cartão)" }) }).last();
  await expect(pay.getByText("Inativa")).toBeVisible();

  // Suporte gera o link de nova senha; o titular usa e entra.
  await admin.goto("/admin/usuarios?q=" + encodeURIComponent(email));
  const card = admin.locator("li", { hasText: email });
  await card.getByRole("button", { name: "Gerar link de nova senha" }).click();
  const link = (await admin.locator("code").first().textContent())!;
  expect(link).toContain("/redefinir-senha/");
  await user.context().clearCookies();
  await user.goto(new URL(link).pathname);
  await user.getByLabel("Nova senha", { exact: true }).fill("senha do suporte 77");
  await user.getByLabel("Repita a nova senha").fill("senha do suporte 77");
  await user.getByRole("button", { name: "Salvar e entrar" }).click();
  await expect(user).toHaveURL(/\/minha-conta/);
  await expect(user.getByText(/Senha redefinida/)).toBeVisible();
  // O link só serve uma vez.
  await user.goto(new URL(link).pathname);
  await expect(user.getByText("Este link expirou ou já foi usado.")).toBeVisible();

  // Suspensão: a sessão cai na hora e o login é recusado.
  await admin.goto("/admin/usuarios?q=" + encodeURIComponent(email));
  await admin.locator("li", { hasText: email }).getByText("Suspender conta").click();
  await admin.locator("li", { hasText: email }).getByLabel(/Motivo/).fill("Teste de suspensão");
  await admin.locator("li", { hasText: email }).getByRole("button", { name: "Confirmar" }).click();
  await expect(admin.getByText(/Conta suspensa\./)).toBeVisible();
  await user.goto("/minha-conta");
  await expect(user).toHaveURL(/\/entrar/);
  await user.getByLabel("E-mail").fill(email);
  await user.getByLabel("Senha").fill("senha do suporte 77");
  await user.getByRole("button", { name: "Entrar" }).click();
  await expect(user.getByText(/Esta conta está suspensa/)).toBeVisible();

  // Tudo isso está no log de auditoria.
  await admin.locator("li", { hasText: email }).getByRole("link", { name: "Ver atividade" }).click();
  await expect(admin.getByText("Redefiniu a senha por link")).toBeVisible();
  await admin.goto("/admin/auditoria?grupo=admin");
  await expect(admin.getByText("Admin suspendeu a conta").first()).toBeVisible();
  await expect(admin.getByText("Admin gerou link de redefinição de senha").first()).toBeVisible();

  // Reativa para não deixar lixo suspenso.
  await admin.goto("/admin/usuarios?q=" + encodeURIComponent(email));
  await admin.locator("li", { hasText: email }).getByText("Reativar conta").click();
  await admin.locator("li", { hasText: email }).getByRole("button", { name: "Confirmar" }).click();
  await expect(admin.getByText(/Conta reativada/)).toBeVisible();

  await admin.goto("/admin/organizacoes?q=Ana");
  await expect(admin.getByText("Ana Ribeiro").first()).toBeVisible();
  await ctxUser.close();
  await ctxAdmin.close();
});

test("vitrine: compara profissionais lado a lado sem conta", async ({ page }) => {
  await page.goto("/vitrine");
  const boxes = page.getByRole("checkbox", { name: "Comparar" });
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole("button", { name: "Comparar selecionados" }).click();
  await expect(page).toHaveURL(/\/comparar\?/);
  await expect(page.getByRole("heading", { name: "Comparar profissionais" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Próximo horário" })).toBeVisible();
  await expect(page.getByRole("table").getByRole("link", { name: "Agendar" })).toHaveCount(2);
  // Sem seleção suficiente, orienta em vez de quebrar.
  await page.goto("/comparar?p=inexistente");
  await expect(page.getByText("Escolha pelo menos dois profissionais")).toBeVisible();
});

test("calendário: link iCal do profissional, com sigilo na psicologia, e troca do link invalida o antigo", async ({ page }) => {
  await login(page, "ana@concord.dev");
  await page.goto("/app/horarios");
  const section = page.locator("#calendario");
  if (await section.getByRole("button", { name: "Gerar link do calendário" }).count()) {
    await section.getByRole("button", { name: "Gerar link do calendário" }).click();
  } else {
    await section.getByRole("button", { name: "Gerar novo link" }).click();
  }
  await expect(page.getByText(/Link do calendário gerado/)).toBeVisible();
  await expect(section.getByText(/eventos saem sem o nome do cliente/)).toBeVisible();
  const url = (await section.locator("code").textContent())!;
  const first = new URL(url).pathname;
  const ics = await (await page.request.get(first)).text();
  expect(ics).toContain("BEGIN:VCALENDAR");
  expect(ics).toContain("(reservado)");
  expect(ics).not.toContain("Maria Oliveira");

  await section.getByRole("button", { name: "Gerar novo link" }).click();
  await expect(page.getByText(/Link do calendário gerado/)).toBeVisible();
  expect((await page.request.get(first)).status()).toBe(404);
  await section.getByRole("button", { name: "Desligar" }).click();
  await expect(page.getByText("Link do calendário desligado.")).toBeVisible();
});

test("status do atendimento: cancelado não volta, e bloqueio sobre atendimento avisa sem cancelar", async ({ page }) => {
  const name = `Cliente Status ${uid()}`;
  await login(page, "juliana@concord.dev");
  const day = 60 + Math.floor(Math.random() * 20);
  await encaixe(page, name, localInput(day, 3, 15));
  await page.getByRole("button", { name: "Confirmar agendamento" }).click();
  await expect(page.getByText("Agendamento criado")).toBeVisible();
  const url = page.url().split("?")[0];

  // Bloqueio em cima do atendimento: avisa, não cancela.
  await page.goto("/app/horarios");
  await page.locator("#start").fill(localInput(day, 2));
  await page.locator("#end").fill(localInput(day, 6));
  await page.getByRole("button", { name: "Bloquear período" }).click();
  await expect(page.getByText(/atendimento já marcado cai dentro desse bloqueio/)).toBeVisible();
  await page.goto("/app/assistente");
  await expect(page.getByText(new RegExp(`${name} está dentro de um bloqueio`))).toBeVisible();
  await page.goto("/app/horarios");
  await page.locator("li", { hasText: "→" }).last().getByRole("button", { name: "Remover" }).click();

  await page.goto(url);
  await page.getByText("Cancelar atendimento").click();
  await page.getByRole("button", { name: "Cancelar este atendimento" }).click();
  await expect(page.locator("main").getByText("Cancelado pelo profissional").first()).toBeVisible();
  // Encerrado: sem botões de status nem de remarcar.
  await expect(page.getByRole("heading", { name: "Atualizar status" })).toHaveCount(0);
  await expect(page.getByText("Remarcar", { exact: true })).toHaveCount(0);
});

test("recuperar senha por chamado: usuário abre, admin gera senha de uso único, usuário entra e cria a nova @mobile", async ({ browser }) => {
  const email = `chamado-${uid()}@teste.dev`;
  const fullName = `Cliente Chamado ${uid()}`;
  const ctxUser = await browser.newContext();
  const user = await ctxUser.newPage();
  await user.goto("/cadastro/cliente");
  await user.getByLabel("Seu nome").fill(fullName);
  await user.getByLabel("E-mail").fill(email);
  await user.getByLabel("Celular (WhatsApp)").fill("(11) 94444-0000");
  await user.getByLabel("Senha").fill(PASSWORD);
  await user.getByRole("checkbox").check();
  await user.getByRole("button", { name: "Criar minha conta" }).click();
  await expect(user).toHaveURL(/\/minha-conta/, { timeout: 15_000 });
  await user.context().clearCookies();

  // Abre o chamado direto na tela de recuperar senha.
  await user.goto("/entrar");
  await user.getByRole("link", { name: "Esqueci minha senha" }).click();
  await user.getByLabel("E-mail da conta").fill(email);
  await user.getByLabel("Nome completo").fill(fullName.toUpperCase());
  await user.getByRole("button", { name: "Abrir chamado" }).click();
  await expect(user.getByText(/Chamado aberto\./)).toBeVisible();
  await expect(user.getByText("senha de uso único")).toBeVisible();

  // Admin recebe, confere e gera a senha.
  const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const admin = await ctxAdmin.newPage();
  await login(admin, "admin@concord.dev");
  await admin.goto("/admin");
  await expect(admin.getByRole("link", { name: /chamados? de recuperação de senha aberto/ })).toBeVisible();
  await admin.goto("/admin/chamados");
  const ticket = admin.locator("li", { hasText: email });
  await expect(ticket.getByText("Nome confere")).toBeVisible();
  await expect(ticket).toContainText("(11) 94444-0000");
  await ticket.getByRole("button", { name: "Gerar senha de uso único" }).click();
  const temp = (await admin.getByTestId("temp-password").textContent())!.trim();
  expect(temp).toMatch(/^.{4}-.{4}-.{4}$/);
  expect(admin.url()).not.toContain(temp); // a senha nunca vai para a URL

  // Usuário entra com a senha de uso único e é obrigado a criar a própria.
  await user.goto("/entrar");
  await user.getByLabel("E-mail").fill(email);
  await user.getByLabel("Senha").fill(temp);
  await user.getByRole("button", { name: "Entrar" }).click();
  await expect(user).toHaveURL(/\/definir-senha/);
  await user.goto("/minha-conta"); // não escapa da troca
  await expect(user).toHaveURL(/\/definir-senha/);
  await user.getByLabel("Nova senha", { exact: true }).fill("minha senha definitiva 5");
  await user.getByLabel("Repita a nova senha").fill("minha senha definitiva 5");
  await user.getByRole("button", { name: "Salvar e continuar" }).click();
  await expect(user).toHaveURL(/\/minha-conta/);
  await expect(user.getByText(/Senha redefinida/)).toBeVisible();

  // A senha de uso único não entra de novo; a nova entra.
  await user.context().clearCookies();
  await user.goto("/entrar");
  await user.getByLabel("E-mail").fill(email);
  await user.getByLabel("Senha").fill(temp);
  await user.getByRole("button", { name: "Entrar" }).click();
  await expect(user.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await login(user, email, "minha senha definitiva 5");
  await expect(user).toHaveURL(/\/minha-conta/);

  // Chamado com e-mail que não existe: mesma resposta para quem pede; o admin vê que não há conta.
  await user.context().clearCookies();
  const ghost = `nao-existe-${uid()}@teste.dev`;
  await user.goto("/recuperar-senha");
  await user.getByLabel("E-mail da conta").fill(ghost);
  await user.getByLabel("Nome completo").fill("Pessoa Inexistente");
  await user.getByRole("button", { name: "Abrir chamado" }).click();
  await expect(user.getByText(/Chamado aberto\./)).toBeVisible();
  await admin.goto("/admin/chamados");
  const ghostTicket = admin.locator("li", { hasText: ghost });
  await expect(ghostTicket.getByText("Conta não encontrada")).toBeVisible();
  await expect(ghostTicket.getByRole("button", { name: "Gerar senha de uso único" })).toHaveCount(0);
  await ghostTicket.getByRole("button", { name: "Recusar" }).click();
  await expect(admin.getByText(/Chamado recusado/)).toBeVisible();
  await admin.goto("/admin/auditoria?grupo=admin");
  await expect(admin.getByText("Admin gerou senha de uso único").first()).toBeVisible();
  await ctxUser.close();
  await ctxAdmin.close();
});
