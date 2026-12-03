# Camisetas Interclasse

Site para representantes de time cadastrarem a lista de camisetas do interclasse (nome do estudante, tamanho, número e nome na camiseta), conferirem e fecharem o pedido. O administrador acompanha todos os times e exporta um CSV geral para usar no CorelDraw.

Os pedidos são **separados por cliente**: cada cliente (uma escola, uma empresa, uma organização) tem os seus próprios times, e um seletor no topo do painel mostra um cliente de cada vez — lista, Kanban, financeiro e CSVs, tudo junto. Veja [Clientes](#clientes-separação-dos-pedidos).

Funciona 100% no navegador (HTML/CSS/JS puro) hospedado no GitHub Pages, usando o **Firebase (Firestore)** como banco de dados na nuvem, gratuito.

## Como funciona

- **`index.html`** — a **loja**: todos os times em andamento numa vitrine (imagem da camiseta, preço e situação do pedido), com **filtro por escola/cliente** e busca pelo nome. O filtro vai para o endereço (`index.html?cliente=ID-DO-CLIENTE`), então o link de um cliente já abre só os times dele.
- **`time.html?id=NOME-DO-TIME`** — a **página do pedido**: imagem, preço, prazo e status no topo, e as abas **Lista** (com o botão **Pagar** e o carrinho) e **Tamanhos e preços** (tabela de medidas). O representante entra pela **engrenagem ⚙️** no canto superior direito, com a senha do time, e ganha as abas **+ Adicionar camiseta** e **Configurações** (data limite e sair do modo representante).
- **`admin.html`** — página de **login** do administrador (e-mail/senha do Firebase Authentication). O acesso fica num link discreto no rodapé de cada página ("Área administrativa"). Ao entrar com a conta administradora, o site leva automaticamente para o Super Admin.
- **`turma.html`** — endereço antigo da página do pedido, mantido só como redirecionamento para `time.html` (os links já compartilhados com os representantes continuam funcionando).
- **`superadmin.html`** — **Super Admin**: cadastra os clientes, cria times (com senha própria para cada um e o contato do representante), controla o **status do pedido** (Aberto → Pagamento 1º lote → Pagamento 1º lote encerrado → Pagamento 2º lote → Pagamento 2º lote encerrado → Finalizado, além de Suspenso e Bloqueado) por um seletor em cada time, edita qualquer time e exporta os CSVs gerais (produção e conferência). Na aba **Produção** dá para montar **levas** — escolher camiseta por camiseta, de times e clientes diferentes, acrescentar unidades avulsas (professores, reposição) e baixar **um CSV por modelo de camiseta** (ver [Aba Produção](#aba-produção-levas-e-um-csv-por-modelo)). Só o Super Admin muda o status (a única exceção é o fechamento automático pela data limite). Também é onde se ajustam os **preços** (geral e o preço próprio de cada time), os **tamanhos de camiseta** e as **configurações gerais** (título do evento, texto do rodapé e um interruptor para abrir/fechar os cadastros de todos os times de uma vez). É uma página protegida: quem não estiver logado como administrador é mandado de volta para o login.

O login do administrador **fica salvo** no navegador e só cai depois de **24h sem nenhum uso** do Super Admin (clique, tecla ou rolagem em qualquer aba); aí o site pede a senha de novo. Abrir a loja ou a página de um pedido no mesmo navegador não derruba mais o login do admin.

O **painel administrativo** é protegido por login de verdade (Firebase Authentication, e-mail/senha), e as regras do Firestore só deixam a conta administradora criar times e alterar tamanhos/configurações. Já a **senha de cada time** é uma proteção simples conferida no site, apenas para evitar edições por engano ou por curiosos — não é um sistema com dados sigilosos.

## Passo a passo da configuração

### 1. Criar o projeto no Firebase

1. Acesse [console.firebase.google.com](https://console.firebase.google.com) e crie um projeto novo (pode desativar o Google Analytics, não é necessário).
2. No menu lateral, vá em **Compilação > Firestore Database** → **Criar banco de dados** → escolha **modo de produção** → selecione uma localização (ex: `southamerica-east1`).
3. Ainda no menu lateral, vá em **Compilação > Authentication** → aba **Sign-in method** e ative **dois** provedores:
   - **Anônimo** — usado automaticamente pelas páginas do aluno (início e time) para gravar os pedidos.
   - **E-mail/senha** — usado no login do painel administrativo.

### 2. Conectar o site ao seu projeto Firebase

1. No console do Firebase, clique no ícone de engrenagem → **Configurações do projeto**.
2. Em **Seus aplicativos**, clique no ícone `</>` (Web) para registrar um app da Web. Dê um nome qualquer (ex: "site interclasse") e clique em registrar.
3. O Firebase vai mostrar um objeto `firebaseConfig` com `apiKey`, `authDomain`, `projectId`, etc.
4. Abra o arquivo **`js/firebase-config.js`** deste projeto e substitua os valores de exemplo pelos valores reais que o Firebase mostrou.

### 3. Publicar as regras de segurança

1. No console do Firebase, vá em **Firestore Database > Regras**.
2. Apague o conteúdo e cole o conteúdo do arquivo **`firestore.rules`** deste projeto.
3. Clique em **Publicar**.

### 4. Criar a conta do administrador (e-mail/senha)

O painel administrativo usa o **login do Firebase Authentication** (e-mail/senha). A senha fica guardada com segurança no Firebase — nunca no código do site. Crie a conta uma única vez:

1. No console do Firebase, vá em **Compilação > Authentication > Users**.
2. Clique em **Adicionar usuário**.
3. Informe o **e-mail** e a **senha** do administrador e salve.
4. Esse e-mail precisa ser o mesmo em dois lugares do projeto (já configurado neste repositório, mas confira se você mudar de e-mail):
   - a constante `MASTER_EMAIL` em **`js/admin.js`**;
   - a função `ehAdmin()` em **`firestore.rules`** (e republique as regras depois de alterar).

> Para trocar a senha depois, use **Authentication > Users** (menu de cada usuário) ou o link "Esqueci a senha". Não há senha no código para editar.

### 5. Publicar no GitHub Pages

1. Crie um repositório novo no GitHub e suba todos os arquivos deste projeto (`index.html`, `time.html`, `admin.html`, `superadmin.html`, as pastas `css/` e `js/`).
2. No repositório, vá em **Settings > Pages**.
3. Em **Source**, selecione **Deploy from a branch**, branch `main`, pasta `/ (root)`. Salve.
4. Aguarde alguns minutos — o GitHub vai mostrar o link do site publicado (algo como `https://seuusuario.github.io/nome-do-repositorio/`).

### 6. Criar os clientes, os times e começar a usar

1. Acesse `SEU-SITE/admin.html` (ou clique em "Área administrativa" no rodapé) e entre com o **e-mail e a senha** do administrador (a conta que você criou no passo 4). O site leva você automaticamente para o **Super Admin** (`superadmin.html`).
2. Na aba **Clientes**, cadastre quem está fazendo o pedido (ex: "Colégio Santa Rita"). Se você atende um cliente só, dá para pular — sem clientes cadastrados o site funciona como antes.
3. Em **Criar novo time**, cadastre cada time com um nome (ex: "3º Ano A - Manhã"), uma senha própria para ele e o cliente a que ele pertence.
4. Compartilhe com cada representante o link do time (`SEU-SITE/time.html?id=ID-DO-TIME`, mostrado após criar) e a senha correspondente. Eles também conseguem chegar lá pela página inicial (`index.html`) — que lista os clientes — ou direto pelo link do cliente (`SEU-SITE/index.html?cliente=ID-DO-CLIENTE`).
5. Cada representante cadastra os alunos e confere a lista (o site avisa se houver números de camiseta duplicados). O representante pode definir uma **data limite para pagamento**: ao passar dessa data, o pedido **fecha automaticamente**. Se não definir data, o time fica **Aberto** até o Super Admin fechar/avançar o status.
6. No painel admin, acompanhe o status de todos os times (use o seletor **Cliente** no topo para ver um cliente por vez e a caixa **🔎 Buscar** para achar um pedido pelo time, pelo nome do estudante ou pelo apelido da camiseta). Faltou alguém na lista? O botão **+ Adicionar camiseta** (time aberto → aba Lista) resolve na hora, mesmo com o pedido fechado. Ao encerrar o **pagamento do 1º lote**, a lista se separa entre o que foi pago (vai para a produção) e o que não foi (fica em aberto). Clique em **Exportar CSV de produção** para baixar, num arquivo só, as camisetas pagas de todos os times no padrão do programa de impressão.

## Empresas (dados separados por empresa)

Para vender o sistema a outras empresas, os dados de cada uma ficam separados em
`orgs/{id}/...` no Firestore (`turmas`, `clientes`, `config`, `precos`, `producao`,
`movimentacoes`, `trabalhos`, `cobrancas` e a equipe em `membros`). As regras
(`adminDe(org)`, `producaoDe(org)`) só deixam cada equipe mexer na própria empresa.

- **Hoje isso está ligado só no ambiente de teste** (`MODO_ORGS` em `js/firebase-config.js`).
  A produção continua com os dados na raiz até o dia da migração.
- A empresa vem do `?org=` do endereço (os links gerados pelo painel já levam). Sem `?org=`,
  vale a empresa padrão (`interkicks`), então os links antigos continuam abrindo.
- No painel, cada pessoa da equipe cai na própria empresa. A conta master vê o card
  **Configurações → Empresas**: cria empresas (com convite de Dono) e abre o painel de cada uma.
- O backend do Mercado Pago recebe `org` na cobrança e grava em `orgs/{org}/cobrancas`
  (referência `lote:<org>:<id>`); cobranças antigas (`lote:<id>`) continuam valendo.
- A geração na nuvem manda o trabalho como `<org>__<id>`.

### Assinatura (cobrança das empresas)

Cada empresa paga uma mensalidade pelo Mercado Pago e pode comprar créditos de IA avulsos.
Planos: **Inicial** R$ 80, **Profissional** R$ 150 e **Fábrica** R$ 250 por mês, com 10, 30 e
70 créditos de IA por mês; pacotes avulsos de 20 (R$ 15), 60 (R$ 39) e 150 (R$ 89) créditos (valores em
`mp-backend/lib/planos.js`). Empresa nova tem **14 dias de teste grátis** (`orgs/{org}.testeAte`).

- O dono assina em **Configurações → Assinatura** (vai para a página do Mercado Pago).
- Teste acabando (3 dias ou menos) ou vencido: aviso no topo do painel. Vencido e sem assinatura:
  não cria time novo; o que já existe continua funcionando.
- A conta master vê o plano de cada empresa em **Empresas**, com **+30 dias** de teste e
  **Isentar** (a empresa padrão é sempre isenta).
- Detalhes do backend e dos avisos do Mercado Pago: `mp-backend/README.md`.

### Migração da produção para empresas

1. **Super Admin → Configurações → Migrar para empresas** (só a conta master vê, e só enquanto
   os dados estão na raiz): copia tudo para `orgs/interkicks/...`. Nada é apagado; pode rodar
   de novo, e a última rodada vale. O relatório confere raiz × empresa coleção por coleção.
2. Logo depois de uma rodada sem falhas: `PRODUCAO_EM_ORGS = true` em `js/firebase-config.js`
   (com a versão dos scripts subida) e, na Vercel, `ORG_PADRAO=interkicks` + republicar o
   `mp-backend` (as cobranças antigas passam a marcar o pagamento na empresa).
3. O que alguém gravar na raiz entre a cópia e o passo 2 fica para trás: rode a cópia de novo
   imediatamente antes de ligar, num horário sem movimento.

Testes: `tools/testes-regras` (`npm test` para as regras, `npm run e2e` e
`npm run e2e-migracao` para os testes de ponta a ponta no emulador).

## Equipe (quem entra no painel)

Além da conta principal (`MASTER_EMAIL`), outras pessoas podem entrar no Super Admin com
a própria conta e um **papel**:

- **Dono** — tudo, inclusive convidar e remover pessoas;
- **Administrador** — tudo, menos mexer na equipe;
- **Produção** — só as abas **Produção** e **Kanban** (as regras negam financeiro, preços e configurações).

Como convidar: **Super Admin → Configurações → Equipe**, digite o e-mail e o papel e clique em
**Convidar**. Mande à pessoa o link do login (`admin.html`); lá ela preenche o e-mail do
convite, escolhe uma senha e clica em **Criar conta (convite)**. Chega um e-mail de
confirmação; depois de confirmar, ela entra normalmente. O convite só vale com o e-mail
confirmado, para ninguém se cadastrar com o e-mail de outra pessoa.

Os papéis ficam em `membros/{uid}` e os convites em `convites/{email}` no Firestore; as
regras (`papel()`, `ehAdmin()`, `ehProducao()` em `firestore.rules`) conferem o papel em cada
gravação. Os testes das regras ficam em `tools/testes-regras` (`npm install && npm test`,
precisa de Java).

## Aba Inicial do Super Admin (times)

A aba **Inicial** mostra só o essencial de cada pedido: o **nome do time** e o **representante**
(com o WhatsApp clicável), agrupados por cliente, com o status e avisos pequenos à direita
(ajustes pedidos, PIX a confirmar, camisetas achadas pela busca). **+ Novo time** abre o
formulário de criação; o time criado já abre na Configuração.

Clicar num time abre o pedido, com o status (seletor) sempre no topo e três abas:

- **Lista** — as camisetas, com **editar**, **registrar pagamento** (seletor por linha),
  aplicar/dispensar ajustes, excluir, **+ Adicionar camiseta** e os CSVs do time.
- **Configuração** — **representante** (nome, WhatsApp e **senha do time**, com os atalhos
  *Copiar link do pedido* e *Enviar link e senha no WhatsApp*), **data limite de pagamento**,
  nome/cliente/modelo do time, a **tabela especial de preço** e a exclusão do time. O que se
  digita fica como rascunho até **Salvar configuração**.
- **Arquivos de produção** — os arquivos da folha EPS (artes PNG, brasão e fonte), a
  **Prévia da arte** — *Arte (sem simulação)*, cada peça no molde com o layout da aba Artes, ou
  *Mockup na camiseta*, as peças vestidas numa camiseta (frente e costas, com a cor da malha
  escolhida) — e as imagens que o cliente vê na loja e na página do pedido.

O time aberto fica no endereço (`superadmin.html#time=ID&aba=config`): recarregar mantém a
tela e o "voltar" do navegador volta para a lista. No **Kanban**, clicar no nome do time abre
ele.

## Backup diário (aba Backup)

Todo dia o Apps Script salva uma cópia de **todos os dados** do site na pasta privada
**"Interclasse Backups"** do seu Google Drive. Os backups dos últimos **30 dias** são protegidos
e os mais antigos **nunca são apagados sem a sua confirmação**. No **Super Admin → Backup** dá
para ver a lista, fazer um backup na hora, baixar e **restaurar** (tudo ou só um time; antes de
restaurar é feito um backup de segurança). Como ativar e restaurar em caso de emergência:
[`apps-script/README.md`](apps-script/README.md#backup-diário-dos-dados).

## Instalar como aplicativo (PWA)

O site pode ser **instalado pelo navegador** e abre como um app, com ícone próprio e sem a
barra do navegador:

- **Computador (Chrome/Edge) e Android:** quando o navegador permite, aparece o botão
  **Instalar app** no topo da página (também dá pelo ícone de instalar na barra de endereço
  ou pelo menu ⋮ → *Instalar app* / *Adicionar à tela inicial*).
- **iPhone/iPad:** abra no **Safari**, toque em **Compartilhar** e escolha **Adicionar à Tela
  de Início** (o botão *Instalar app* mostra esse passo a passo).

São dois apps: instalando pela **loja** (`index.html`, página do time) abre a loja; instalando
pelo **Super Admin** (`superadmin.html` ou o login) abre direto o painel.

Detalhes: `manifest.webmanifest` e `manifest-admin.webmanifest` descrevem os apps, os ícones
ficam em `img/app/` e o `sw.js` (service worker) busca tudo **sempre da internet primeiro** —
as atualizações chegam como antes, pelos `?v=` dos scripts. Sem internet, abre a última cópia
guardada das telas, mas os pedidos e pagamentos precisam de conexão. O app instalado precisa
do site em **HTTPS** (o GitHub Pages já é).

## Contato do representante (WhatsApp)

Cada time pode guardar **quem responde por ele** — nome e WhatsApp — para a organização
falar com essa pessoa em um clique, sem procurar o telefone em outro lugar.

- **Onde cadastrar:** Super Admin → aba **Inicial**. No formulário **+ Novo time** (os
  campos são opcionais) ou depois, abrindo o time → **Configuração**.
- **Como usar:** no card do pedido, o **nome** e o **número** viram links — clicar em
  qualquer um dos dois abre a conversa no WhatsApp com a mensagem já escrita, citando o
  time e a situação atual do pedido (ex.: *"Olá, Ana! Aqui é da organização do interclasse,
  sobre o pedido de camisetas do time 3º Ano A (situação: Fechado)."*).
- O mesmo atalho aparece no card do **Kanban**, que é onde se acompanha o andamento dos
  pedidos — clicar no link não atrapalha o arraste do card.
- Informe o número **com DDD** (ex.: `(11) 91234-5678`). Se o número não servir para o
  WhatsApp, o contato aparece como texto simples, marcado com *(sem WhatsApp)* — melhor do
  que um link que não abre.

> O contato fica no próprio time (`representanteNome` e `representanteTelefone`) e é
> **visível só no painel administrativo**: a página pública do pedido não mostra o telefone
> de ninguém.

## Clientes (separação dos pedidos)

Cada **time** pertence a um **cliente** — quem faz o pedido. É assim que os pedidos de
clientes diferentes ficam separados, sem se misturarem em nenhuma tela.

- **Cadastrar:** Super Admin → aba **Clientes** → *Novo cliente* (nome e, se quiser, um
  contato). Dá para editar e excluir depois. A exclusão só é permitida quando o cliente
  não tem mais nenhum time — mova os times antes, pela **Configuração** do time.
- **Vincular um time:** o cliente é escolhido no formulário **Criar novo time** e pode ser
  trocado a qualquer momento na **Configuração** do time. Time sem cliente continua funcionando e
  aparece agrupado como **Sem cliente**.
- **Ver um cliente de cada vez:** o seletor **Cliente**, no topo do painel, vale para o
  Super Admin inteiro — lista de times, Kanban, Financeiro, resumo de pagamentos e as
  exportações. Com um cliente escolhido, os CSVs saem só com os dados dele e o nome do
  arquivo ganha o cliente no fim (ex.: `producao-interclasse-geral-colegio-alfa.csv`).
- **Link do cliente:** `index.html?cliente=ID-DO-CLIENTE` abre a tela inicial já com os
  times daquele cliente — é o link para compartilhar com ele. Sem o parâmetro, a tela
  inicial mostra a lista de clientes para escolher.
- **Ocultar da loja:** o botão **Ocultar da loja** (aba **Clientes**, no card do cliente,
  ou time aberto → **Configuração** → *Visibilidade na loja*) tira o cliente — com todos os
  times dele — ou um time só da loja (`index.html`), inclusive do link
  `index.html?cliente=...`. Nada é apagado: o painel continua mostrando tudo (com o selo
  *Oculto na loja*), e o link direto do time (`time.html?id=...`) continua abrindo para
  quem já o tem. **Mostrar na loja** desfaz.
- **Ocultar o preço:** time aberto → **Configuração** → *Visibilidade para o cliente* →
  **Ocultar o preço**. O pedido continua na loja e a página dele abre normalmente (lista,
  status, tamanhos), mas **sem o valor da camiseta**: some do card da loja, do topo da página
  do pedido, da aba de tamanhos (que passa a se chamar só *Tamanhos*), dos botões *Pagar* e
  da barra do carrinho. O pagamento continua funcionando — o valor aparece só na tela do PIX,
  na hora de pagar. **Mostrar o preço** desfaz.
- **No Financeiro**, com mais de um cliente na conta, a *Visão geral* ganha o quadro
  **Por cliente** (previsto, recebido, a receber, % e lucro) e a tabela por time ganha a
  coluna do cliente. Os CSVs do Financeiro e o de conferência também trazem o cliente.

> No Firestore os times continuam na coleção `turmas` (o nome antigo), para não quebrar os
> dados já cadastrados; os clientes ficam em `clientes`. O nome da coleção fica isolado na
> constante `COL_TIMES` (`js/utils.js` e `mp-backend/lib/firebase.js`). Depois de atualizar,
> **republique o `firestore.rules`** no console do Firebase — a versão anterior não conhecia
> a coleção `clientes`.

## Busca de pedidos (Super Admin)

A caixa **🔎 Buscar**, no topo do painel (logo acima do menu de abas, junto do seletor de
cliente), acha um pedido sem precisar abrir time por time.

- **Onde procura:** no **time** (nome, cliente, modelo e representante) e, dentro dele, em
  cada camiseta — **nome do estudante**, **apelido** (nome na camiseta) e **número**. A
  palavra `goleiro` junta todos os [goleiros](#goleiro-camiseta-de-cor-especial) de uma vez.
- **Onde vale:** na lista de times da aba **Inicial** e no **Kanban** — as telas de pedidos.
  As abas **Financeiro**, **Produção** e **Pagamentos** e as exportações continuam seguindo
  só o seletor **Cliente**, para os totais não mudarem por causa de uma busca.
- **Como escreve:** sem se preocupar com acentos nem com maiúsculas — `joao` acha "João" e
  `3o ano` acha "3º Ano A". Com **mais de uma palavra**, todas precisam bater, e elas podem
  vir de lugares diferentes: `3o maria` acha a Maria do 3º Ano A.
- **O que aparece:** só os pedidos que combinam. Quando quem combinou foi uma camiseta, o
  time aparece marcado com 🔎 e, ao abrir, a aba Lista mostra só as camisetas encontradas, com o aviso *"Mostrando 1
  de 3 camiseta(s)"* — o botão **Ver lista completa** abre o time inteiro, com as linhas
  encontradas em destaque. O resumo ao lado da caixa conta quantos pedidos e quantas
  camisetas a busca achou.
- **Para limpar:** o botão **Limpar**, o **×** do próprio campo ou a tecla **Esc**.

> A busca **soma** com o seletor **Cliente**: com um cliente escolhido, ela procura só
> dentro dos pedidos dele.

## Adicionar uma camiseta pelo Super Admin

O cadastro normal é feito pelo representante, na página do time, com a senha. Mas quase
sempre aparece **o nome que faltou** — e quase sempre depois de o pedido fechar. Para isso,
o card de cada time (aba **Inicial**) tem o botão **+ Adicionar camiseta**.

- Abre um formulário curto: **nome** e **tamanho** obrigatórios; número, nome na camiseta e
  a marca de [goleiro](#goleiro-camiseta-de-cor-especial) são opcionais. Deixando o *nome na
  camiseta* em branco, vai estampado o nome do estudante.
- **Funciona em qualquer status** — inclusive com o pedido fechado, suspenso ou bloqueado,
  que é justamente quando o esquecido aparece. Se o pedido já estiver em produção
  (Impressão em diante), o formulário avisa: a camiseta nova entra como pendente e **não
  está nos CSVs já exportados**.
- Se o **número** já for de outra pessoa do time, aparece um aviso na hora da digitação
  (dizendo de quem é) — mas não trava o cadastro, igual à conferência da página do time.
- Depois de salvar, o formulário **continua aberto e limpo**, para cadastrar um atrás do
  outro; o tamanho volta para *Selecione...* de propósito, para ninguém repetir sem querer
  o tamanho do anterior. Fecha no **×**, no **Esc** ou clicando fora.
- A camiseta entra como **pendente**; o pagamento se marca na coluna *Pagamento* da lista.

## Status do pedido

Cada time tem um **status**, mudado pelo Super Admin no card do pedido (aba **Inicial**) ou
arrastando o card no **Kanban**. Para mudar **vários de uma vez**, marque as caixas à esquerda
dos times na lista da aba **Inicial** (ou **Selecionar todos**, que pega os times da lista
atual, respeitando o cliente e a busca), escolha o status na barra do topo e clique em
**Aplicar** — o site confirma antes, mostrando quais times vão mudar. A ordem normal é a linha do tempo do pedido:

**Aberto** → **Pagamento 1º lote** → **Pagamento 1º lote encerrado** → **Pagamento 2º lote** →
**Pagamento 2º lote encerrado** → **Finalizado**

- O representante **cadastra e edita** nomes em *Aberto*, *Pagamento 1º lote* e *Pagamento
  2º lote*; com o pagamento de um lote encerrado, a lista trava.
- O **pagamento** é aceito em *Pagamento 1º lote* e *Pagamento 2º lote* — quem não pagou no
  1º lote tem uma segunda chance no 2º.
- Com o **pagamento do 1º lote encerrado** o pedido está em produção: o que foi pago segue
  para os lotes de produção, o que não foi fica em aberto.
- O andamento da produção (Design → Impressão e corte → Costura → Logística → Entregue →
  Finalizado) é acompanhado **por lote**, não pelo pedido — ver
  [Aba Produção](#aba-produção-levas-e-um-csv-por-modelo).
- O time também fecha sozinho (*Aberto* → *Pagamento 1º lote*) quando passa a **data limite**.
- Os times gravados com a sequência antiga caem na etapa equivalente: *Fechado* e *Pagamento
  em andamento* viram *Pagamento 1º lote*; *Pagamento encerrado*, *Impressão*, *Costura*,
  *Logística* e *Entregue* viram *Pagamento 1º lote encerrado*.

Fora dessa linha existem dois status que **travam o pedido** — sem cadastrar ou editar
nomes e sem receber pagamento:

- **Suspenso** ⏸ — pausa temporária da organização. A página do time avisa que o pedido
  está suspenso e pede para tentar mais tarde.
- **Bloqueado** 🚫 — trava por decisão da organização (pendência com o cliente, pedido em
  disputa...). A página do time avisa que o pedido está bloqueado e manda falar com a
  coordenação.

Para destravar, é só devolver o pedido ao status em que ele estava — nada se perde no
caminho: a lista, os pagamentos e o histórico continuam como estavam.

### Finalizado (arquivo)

**Finalizado** é a última etapa: o pedido acabou e vai para o **arquivo**. Ele sai da lista
principal da aba **Inicial** (fica na seção recolhível **📦 Arquivados**, no fim da página),
do **Kanban** (a coluna *Finalizado* só recebe cards — arraste um pedido para lá para
arquivá-lo — e mostra quantos há) e da **tela inicial** do site. Continua contando no
**Financeiro**, e o link direto do time segue abrindo, só para consulta. Para tirar um pedido
do arquivo, é só mudar o status dele.

## Goleiro (camiseta de cor especial)

O goleiro joga com uma camiseta de **cor diferente**, para ser identificado em quadra. Na
lista isso é uma marca na camiseta — e ela acompanha o pedido até a impressão.

- **Quem marca:** o **Super Admin**, na lista de qualquer time (aba Inicial), e **quem
  administra a lista do time** com a senha, na página do pedido. Nos dois lugares é a
  coluna **Goleiro**: um clique na caixa marca ou desmarca, e já fica salvo.
- **Ao cadastrar:** o formulário da página do time tem a opção *🧤 É goleiro (camiseta de
  cor especial)* — dá para marcar na hora ou depois, na lista.
- **Quando pode mudar:** o representante marca enquanto a lista aceita nomes (Aberto,
  Fechado ou Pagamento em andamento, com os cadastros gerais abertos); o Super Admin
  marca **sempre**, mesmo com o pedido já fechado. Quem só está olhando a lista, sem a
  senha, vê a marca 🧤 mas não altera nada.
- **Onde aparece:** contagem de goleiros no resumo da página do time, no card do time e no
  resumo da aba Pagamentos; marca 🧤 nas listas da aba Produção; e a busca do topo do
  painel encontra todos de uma vez com a palavra `goleiro`.

**Na impressão, a cor diferente vira arquivo diferente** — não dá para misturar as duas
cores no mesmo arquivo:

- **CSV de produção** (aba Inicial e Configurações): sai o arquivo de sempre, com o mesmo
  nome e o mesmo formato, e — **só quando houver goleiro** — um segundo arquivo
  `...-goleiros.csv` com eles. Sem nenhum goleiro na lista, nada muda em relação a antes.
- **Aba Produção (levas):** o goleiro vira uma variação do modelo, `<arte> — goleiro`, e
  ganha o seu próprio CSV no *Baixar CSVs por modelo*.
- **CSVs de conferência:** coluna `Goleiro` (Sim/Nao) em todos eles.
- **Artes do goleiro:** no time aberto, as abas *Arquivos de produção* e *Editar arte* têm
  o seletor **Camiseta comum | 🧤 Goleiro**. Em *Goleiro* dá para enviar artes das peças,
  detalhe da manga, brasão e fonte próprios dele e ajustar posição, cores e o que aparece
  só na camiseta do goleiro. **O que não for enviado ou mudado usa o da camiseta comum**
  (o espaço aparece apagado, com "Usa o da camiseta comum"). A prévia/mockup mostra a
  variante escolhida, e a folha EPS dos goleiros (`...-goleiros.eps`) já sai com ela. Fica
  em `producao.goleiro` do time, no mesmo formato de `producao`.

> A marca fica no campo `goleiro` da camiseta. Camisetas cadastradas antes desta versão
> entram como "não goleiro", sem nada a corrigir.

## Prof (camiseta de professor)

Marca **só para organização**: indica quais camisetas são de professor, para separar e
entregar. Não muda nada na impressão — a camiseta sai no mesmo CSV de produção e na mesma
leva das demais.

- **Quem marca:** igual ao goleiro — o **Super Admin** (sempre) e quem administra a lista do
  time com a senha (enquanto a lista aceita nomes), na coluna **Prof**. Também dá para marcar
  ao cadastrar (*🎓 É camiseta de professor*).
- **Onde aparece:** contagem 🎓 no resumo da página do time, no card do time e no resumo da
  aba Pagamentos; marca 🎓 nas listas da aba Produção; coluna `Prof` (Sim/Nao) nos CSVs de
  conferência; a busca do topo do painel encontra todos com a palavra `prof`.

> A marca fica no campo `prof` da camiseta. Camisetas antigas entram como "não prof".

## Aba Financeiro (Super Admin)

A aba **Financeiro** tem sete visões, escolhidas pelas sub-abas no topo. Todas usam o preço em vigor em cada time (a tabela geral da aba **Pagamentos** ou o [preço personalizado do time](#preço-personalizado-por-time)) e os custos de impressão/costureira por grupo (aba **Tamanhos**), e atualizam em tempo real conforme os pagamentos entram.

- **Visão geral** — previsto, recebido e a receber; percentual recebido; custos, taxas do Mercado Pago e lucro (previsto e realizado); quanto entrou hoje e nos últimos 7 dias; e o resumo por time. Os cards **Custos previstos** e **Lucro realizado** abrem um detalhe ao clique: o primeiro quebra o custo em impressão e costureira; o segundo mostra a conta inteira — receita recebida, os **custos realizados** (impressão + costureira das camisetas já pagas) e as taxas do Mercado Pago e o custo das **camisetas internas** (que não têm receita, mas são produzidas). Na tabela por time, a coluna *Custo prev.* também abre o detalhe daquele time.
- **Extrato diário** — o que entrou em cada dia, com quantidade, PIX, dinheiro, total do dia, taxa do Mercado Pago e acumulado no período. Clique num dia para abrir a lista de pagamentos daquele dia (hora, aluno, time, tamanho, forma, taxa e líquido).
- **Evolução** — hoje, ontem, últimos 7 dias (com a variação em relação aos 7 anteriores), gráfico de entradas por dia, fechamento por semana e a projeção de quando o valor em aberto termina de entrar, no ritmo atual.
- **A receber** — fila de conferência dos alunos que avisaram que pagaram (com botão para confirmar o recebimento), tempo em aberto das pendências por faixa (até 3 dias, 4 a 7, 8 a 15, mais de 15), pendências por time e as maiores pendências individuais.
- **Resultado (DRE)** — demonstrativo da receita menos os custos (impressão, costureira, as camisetas internas e as taxas do Mercado Pago), lucro previsto e realizado, margem, ticket médio, custo médio unitário e a rentabilidade por time e por grupo de tamanho.

- **Movimentações** — o **caixa**: lance à mão os **saques** (dinheiro que você retira), os **pagamentos** (despesas pagas: impressão, costureira, malha, frete...) e **entradas** avulsas (aporte, ajuste). Cada lançamento tem valor, data, descrição, forma (PIX, transferência, dinheiro...), categoria (nos pagamentos) e, se quiser, o time. O card **Disponível para saque** mostra o *lucro realizado* (o mesmo da Visão geral: recebido − custos das camisetas pagas − taxas do Mercado Pago − internas) menos tudo o que já foi sacado, com os saques do período logo abaixo. O card **Saldo em caixa** mostra *recebido dos pedidos (líquido da taxa do Mercado Pago) + entradas − saques − pagamentos*. Abaixo fica o **histórico**, com filtro de período, time e tipo. Nada é apagado: **Cancelar** tira o lançamento do saldo, mas ele continua no histórico (riscado, com a data e o motivo) — marque *Mostrar canceladas* para vê-los. Um pagamento pode ficar como **A pagar** (conta em aberto): ele aparece no aviso *Contas a pagar*, não sai do saldo e ganha o botão **Marcar como pago** para quando for quitado. Um pagamento também pode ser ligado a um **lote** (ver abaixo); os que não estão num lote não mudam o DRE.

O **Extrato diário** e a **Evolução** têm filtro de período (hoje, 7 dias, 30 dias, tudo ou um intervalo personalizado) e filtro por time; a visão **A receber** tem só o filtro por time, porque mostra sempre a situação de hoje.

O botão **Exportar CSV da visão** baixa exatamente a visão aberta: resumo por time (`financeiro-interclasse.csv`), extrato analítico com uma linha por pagamento (`extrato-recebimentos.csv`), consolidado por dia (`recebimentos-por-dia.csv`), pendências (`a-receber-interclasse.csv`), o DRE completo (`resultado-interclasse.csv`), o histórico de movimentações (`movimentacoes-interclasse.csv`) ou os custos por lote (`custos-por-lote-interclasse.csv`).

- **Custos por lote** — cada **lote** é uma leva da aba **Produção**. Lance o que foi gasto nele (ex.: *Lote 1 — impressão R$ 800*, botão **+ Lançar custo**) e o site divide o total pelo número de unidades do lote: esse é o **custo real por unidade** daquelas camisetas, que passa a valer no Financeiro inteiro (Visão geral, DRE, lucro previsto e realizado) no lugar da estimativa. **Impressão** e **Costureira** substituem o custo da aba Tamanhos; as outras categorias (malha, frete, material…) somam como *outros custos*. Se entrar ou sair camiseta do lote, o custo por unidade é recalculado na hora. As camisetas que **ainda não foram para a produção** (fora de lote com custo) passam a usar o **custo projetado** pelo lote mais recente com custo de cada categoria: em Impressão e Costureira, a tabela da aba Tamanhos é corrigida pelo mesmo fator (real ÷ tabela daquele lote), mantendo a diferença entre os tamanhos; em malha, frete e outros, vale o custo por unidade do lote. O quadro *Custo projetado* mostra o que está valendo. A tabela compara o custo real por unidade com o da tabela e mostra a diferença. **Impressão por metro linear:** o botão **📏 Impressão por metro** de cada lote encaixa num rolo só as peças de todas as camisetas do lote — os moldes reais de cada tamanho (aba Tamanhos), reforço de ombro e etiqueta, com a faca de 3 mm — usando a largura útil do rolo, o espaço entre peças e o giro, igual à folha EPS. Ele mostra o comprimento do encaixe, o aproveitamento, a área perdida e o *mínimo teórico* (área das peças ÷ largura, 100% de aproveitamento). O encaixe do site é retangular; se o arquivo final foi reorganizado para aproveitar melhor o espaço, informe os **metros do arquivo final** — o custo usa eles. Com o preço por metro, sai o custo total e o custo de impressão por tamanho, e **Lançar como custo de impressão do lote** grava o pagamento (com os metros, o preço e o aproveitamento guardados). O custo de **impressão** de um lote é sempre rateado pela **área das peças** de cada camiseta — um GG paga mais que um P, e o espaço entre as peças e a sobra do rolo se dividem na mesma proporção; se faltar o molde de algum tamanho, a divisão volta a ser igual por unidade. Costureira e os demais custos continuam iguais por unidade. As unidades **avulsas** do lote (sem pedido) também recebem a sua parte, que aparece como *Custo das avulsas dos lotes* (só com o seletor Cliente em *Todos*). O custo do lote é um pagamento comum: também aparece em Movimentações (e sai do saldo quando estiver pago). O card de cada leva na aba Produção mostra o total e o custo por unidade.

> As movimentações ficam na coleção `movimentacoes` do Firestore, que só a conta administradora lê e grava. Depois de atualizar, **republique o `firestore.rules`** no console do Firebase — sem isso a aba mostra um aviso e não consegue lançar.

### Taxas do Mercado Pago

Quando a [confirmação automática](#confirmação-automática-mercado-pago--opcional) está ligada, o
aviso que o Mercado Pago manda ao aprovar o pagamento **já traz a tarifa cobrada** (`fee_details`)
e o valor líquido (`transaction_details.net_received_amount`). O webhook grava os dois em cada
camiseta da cobrança — rateando a taxa na proporção do preço de cada uma, quando a cobrança tem
mais de uma —, então o Financeiro mostra o que de fato caiu na conta, sem ninguém digitar nada:

- **Visão geral** — card *Taxas do Mercado Pago* (com o percentual médio sobre o que veio online),
  o líquido ao lado do recebido e o *Lucro realizado* já descontando as taxas.
- **Extrato diário** — coluna de taxa por dia e, no detalhe, taxa e líquido de cada pagamento.
- **Resultado (DRE)** — linha `(-) Taxas do Mercado Pago` entre a receita recebida e o lucro realizado.
- Os CSVs do resumo por time, do extrato, do consolidado por dia e do DRE trazem as colunas de
  taxa e líquido.

O **previsto** continua sem taxa: ela só existe depois que o pagamento acontece, e varia com o
meio de pagamento. Pagamento em dinheiro ou PIX marcado na mão não tem taxa — e marcar um
pagamento manualmente no Super Admin apaga a taxa que porventura estivesse gravada naquela
camiseta. Cobranças pagas antes desta versão ficam sem taxa registrada (entram como zero).

> O extrato por dia usa a data em que o pagamento foi confirmado. Pagamentos confirmados antes de o sistema passar a gravar essa data aparecem num aviso à parte, fora do agrupamento por dia (mas continuam somando no total recebido).

## Sobre os CSVs exportados

São dois formatos, com finalidades diferentes.

### CSV de produção (o que vai para a impressão)

É o arquivo que o programa de impressão importa. **Só entram as camisetas pagas** — ver
[Produção: pago x pendente](#produção-pago-x-pendente) logo abaixo.

- **Sem linha de cabeçalho**: a primeira linha já é a primeira camiseta.
- Coluna **A: nome na camiseta** (o que vai estampado nas costas; se estiver vazio, usa o
  nome do estudante), **B: número**, **C: tamanho**.
- Separador **vírgula**, UTF-8 **sem BOM** — o BOM grudaria no primeiro nome do arquivo.
- Arquivos: `producao-<time>.csv` (por time) e `producao-interclasse-geral.csv` (todos).
- Havendo [goleiro](#goleiro-camiseta-de-cor-especial) na lista, os goleiros saem num
  arquivo irmão (`producao-<time>-goleiros.csv`), porque a camiseta deles é de outra cor.
- A aba **Produção** usa exatamente este formato, mas com um arquivo **por modelo de camiseta**:
  `producao-<leva>-<modelo>.csv` — e o goleiro entra como o modelo `<arte> — goleiro`. Lá o que entra é o que você escolheu, pago ou não — ver
  [Aba Produção](#aba-produção-levas-e-um-csv-por-modelo).

```csv
ANINHA,10,M
"Carla, a Craque",3,P
BRUNO,7,G
```

> Valores com vírgula ou aspas saem entre aspas, como manda o padrão CSV.

### CSV de conferência (a lista completa)

Para conferir o pedido e os pagamentos.

- Colunas: `Cliente`, `Time`, `Nome do Estudante`, `Tamanho`, `Numero`,
  `Nome na Camiseta`, `Goleiro`, `Pago`, `Forma Pagto`.
- Separador `;` e codificação UTF-8 com BOM — abre corretamente no Excel, sem problemas de
  acentuação.
- É o que o representante baixa na página do time, e o que o Super Admin baixa nos botões
  **CSV de conferência**.

## Produção: pago x pendente

A lista da página do time vem em dois blocos:

- **Camisetas em aberto (não pagas)**, em cima.
- **Camisetas em produção por lote**, embaixo: um grupo para cada lote (leva da aba
  **Produção**), com a barra de etapas do lote (**Design → Impressão e corte → Costura →
  Logística → Entregue → Finalizado**). As pagas que ainda não entraram em nenhum lote
  aparecem em *Pagas, aguardando lote*. Uma camiseta adiantada num lote sem ter sido paga
  (a de um professor, por exemplo) aparece no lote dela.

A lista do time no **Super Admin** usa o mesmo agrupamento. Com o **pagamento do 1º lote
encerrado** (e nas etapas seguintes), a página do time também explica a situação num aviso.

A separação é sempre calculada na hora, a partir do pagamento: se um pendente pagar depois
(o Super Admin confirma o pagamento na lista), ele entra na produção e passa a sair no CSV
na próxima exportação.

> Isso vale para os CSVs **do pedido** (aba Inicial e Configurações). Na aba **Produção**, quem
> escolhe o que entra é você, camiseta por camiseta — é por lá que se adianta a impressão de uma
> camiseta ainda não paga.

## Aba Produção (levas e um CSV por modelo)

O CSV da aba **Inicial** exporta um pedido inteiro (e só o que foi pago). A aba
**Produção** faz o contrário: você **monta a leva** escolhendo camiseta por camiseta.
É o caminho para adiantar um pedaço de um pedido junto com outro — algumas unidades de
professores saindo na mesma impressão das camisetas de outro time, por exemplo.

Uma **leva** é o que vai para a impressão de uma vez. Cada camiseta dela carrega o seu
**modelo** (a arte que será impressa) e, na exportação, a leva sai **dividida por modelo**:
um arquivo para cada arte, porque cada uma é uma abertura diferente no programa de impressão.

### Como se usa

1. **Crie a leva** (nome e, se quiser, uma observação). Ex.: *"Leva 1 — professores + 3º Ano A"*.
2. **Escolha as camisetas** no card *Escolher camisetas*: marque uma a uma ou use os atalhos
   **Marcar todas** / **Marcar só as pagas** de cada time. Filtre por time, pagamento, tamanho
   ou pelo nome; o seletor **Cliente** do topo vale aqui também.
3. Clique em **Enviar para a produção** e escolha a leva de destino (ou crie uma na hora).
4. **Acrescente as avulsas**, se houver: dentro da leva, em *"+ Acrescentar camisetas avulsas"*,
   informe o modelo e cadastre uma a uma (com quantidade) ou **cole uma lista** — uma camiseta
   por linha, no formato `nome, número, tamanho`.
5. **Baixe os CSVs**: **Baixar CSVs por modelo** gera um arquivo para cada arte da leva; ou use
   **CSV deste modelo** no bloco de um modelo só. O **CSV de conferência** traz a leva inteira
   num arquivo, com time, cliente, modelo e pagamento.

Cada leva é um **lote** e tem a sua etapa — **Design**, **Impressão e corte**, **Costura**,
**Logística**, **Entregue** e **Finalizado** —, escolhida no card da leva. Ela **não** mexe
no status do pedido de nenhum time, mas aparece para o cliente: na página do time, as
camisetas em produção ficam agrupadas por lote, cada um com a sua barra de etapas. Como as
levas são só do admin, o painel grava em cada camiseta de pedido uma cópia do lote dela
(`loteProducao`: id, nome e etapa) e a mantém em dia sozinho sempre que você envia ou tira
camisetas, renomeia, muda a etapa ou exclui a leva (se a camiseta estiver em mais de uma
leva, vale a mais recente). As levas antigas passam para as etapas novas: *Em montagem* →
Design, *Enviada para impressão* → Impressão e corte, *Concluída* → Finalizado.

### O modelo (o que divide os arquivos)

O modelo de cada camiseta vinda de um pedido é, por padrão, o **nome do time** (cada time tem a
sua arte). Para mudar, use a **Configuração** do time → **Modelo da camiseta (arte)**:

- dois times que usam a **mesma arte**: dê a eles o mesmo nome de modelo e eles saem
  **num arquivo só**;
- um time cuja arte é diferente da dos outros: um nome de modelo próprio o separa.

Dentro da leva, cada linha ainda tem um seletor de modelo — dá para mover uma camiseta
específica para outra arte (ou para uma nova, pela opção *"Outro modelo…"*) sem mexer no time.

### Pago x não pago

Diferente do CSV da aba Inicial, a leva **não filtra por pagamento**: quem decide o que entra é
você. É isso que permite adiantar a produção de camisetas ainda não pagas. A tela mostra a
situação de pagamento de cada linha, e o aviso na hora de enviar diz quantas ainda não foram
pagas.

### Camisetas que mudam depois de entrar na leva

O que vai para o CSV é sempre o **cadastro de agora**: se o nome for corrigido depois de a
camiseta entrar na leva, o arquivo sai com o nome corrigido (a linha fica marcada como
*"Mudou no pedido depois de entrar na leva"*). A leva também guarda uma **cópia** do que estava
valendo na hora de enviar — ela só é usada se a camiseta for apagada do pedido, e nesse caso a
linha aparece destacada como *"Já não existe no pedido"*, para você conferir antes de imprimir.

> Vários downloads de uma vez: **Baixar CSVs por modelo** dispara um arquivo por modelo, em
> fila. Na primeira vez o navegador costuma pedir permissão para baixar vários arquivos do site.

> No Firestore as levas ficam na coleção `producao` (uma leva por documento) e as camisetas
> escolhidas na subcoleção `itens`. É controle interno, então **nem a leitura é pública**: só a
> conta administradora entra. Depois de atualizar, **republique o `firestore.rules`** no console
> do Firebase — a versão anterior não conhecia a coleção `producao`.

## Folha EPS CMYK personalizada (produção)

Em vez de montar nome e número camiseta por camiseta no CorelDRAW, o site monta a **folha de
impressão** de cada pedido em **EPS CMYK**: cada peça de cada camiseta com o **molde de corte**
do tamanho dela, a **arte do time** adaptada ao tamanho, o **brasão** e o nome/número em
**curvas**, encaixadas para aproveitar a folha. São três lugares:

### 1. Moldes de corte (aba **Tamanhos**)

Um **EPS por peça em cada tamanho** — Frente, Costas, Manga esquerda, Manga direita (cada manga
tem a sua faca de corte) e **Gola** —, no tamanho real (lido do `%%BoundingBox`). Em **Enviar vários**,
escolha todos de uma vez: o site reconhece a peça e o tamanho pelo nome do arquivo
(`costas-M.eps`, `manga esq GG.eps`, `manga dir P.eps`, `gola M.eps`). A **prévia** de cada molde é desenhada pelo
próprio site (Ghostscript no navegador, ~16 MB baixados só na primeira vez); se não der, a
célula oferece enviar um PNG. Escolha o **tamanho base** (padrão: M) — é nele que o layout é
marcado e é para ele que as artes são feitas.

O site também lê o **contorno** de cada molde (a linha de corte: o maior desenho do EPS,
convertido pelo Ghostscript num PDF simples — funciona com EPS do Corel, do Illustrator...). É
com ele que a arte é **recortada no formato da peça**. Moldes enviados antes disso aparecem com
"⚠️ sem contorno" ou "⚠️ contorno retangular": use **Reler contornos** no topo da tabela (relê
todos os moldes). O contorno é a **linha de corte traçada** do EPS; o fundo preenchido do tamanho
da página e os caminhos de recorte são ignorados. Sem contorno, a arte daquela peça sai
retangular (a geração avisa).

### 2. Arquivos do time (time aberto → **Arquivos de produção**)

- A **arte de cada peça em 600 dpi**, de preferência em **TIFF CMYK**. Em cada tamanho ela é
  **esticada para cobrir o molde inteiro** (largura e altura, cada uma no seu, mais a sangria),
  então não sobra nenhuma fresta branca; quem dá o formato é o recorte no contorno do molde.
  - **TIFF CMYK (recomendado, cor exata):** os valores de tinta do arquivo vão para a folha sem
    nenhuma conversão. No Corel, use Arquivo → Exportar → TIFF, com modo de cor **CMYK (32 bits)**,
    compressão **LZW** e 600 dpi. São aceitos 8 ou 16 bits por canal, canal alfa, faixas ou
    ladrilhos e compressão LZW, ZIP/Deflate, PackBits ou nenhuma. JPEG dentro do TIFF e BigTIFF
    não são aceitos.
  - **PNG** (8 bits, RGB/RGBA, sem entrelaçamento): o **PNG não guarda CMYK**, porque o Corel e o
    Photoshop sempre exportam PNG em RGB. Na folha, o PNG é convertido para CMYK:
    - **com o perfil CMYK** enviado em **Configurações → Perfil de cor CMYK (ICC)**, usando o
      LittleCMS. A cor fica **próxima à do Corel**, desde que o perfil e a intenção sejam os mesmos
      que o Corel usa. Se o PNG tiver perfil embutido, a conversão parte dele; senão, do sRGB;
    - **sem perfil**, por uma fórmula simples, e aí a cor sai diferente da arte original.
  - O espaço do arquivo mostra o que foi enviado: "TIFF CMYK (cor exata)" ou "PNG (RGB → CMYK)".
  - **Miniatura do TIFF CMYK:** a imagem da tela (prévia e mockup) é convertida de CMYK para RGB
    **com o perfil de cor**: o que vem embutido no TIFF ou, se não houver, o das Configurações. Sem
    perfil, a conta simples deixa roxos e lilases azulados demais. Só a tela muda; a impressão usa
    os valores CMYK do arquivo. Para as artes enviadas antes desta correção, use **"Refazer
    miniatura"** no espaço da arte: ele refaz a imagem sem precisar subir o TIFF de novo.
  - **Resolução real por tamanho:** a arte é feita para o molde base e esticada nos outros tamanhos,
    então perde resolução nos maiores. O espaço mostra os dois extremos, por exemplo "302 ppi no M ·
    216 ppi no G4".
    - Abaixo de **200 ppi** no pior tamanho, fica em âmbar.
    - Abaixo de **150 ppi**, fica em vermelho, e o site pergunta antes de enviar.

    Na prática, uns **300 ppi no tamanho base** bastam para o G4 ficar acima de 200 ppi. Com isso,
    não é preciso exportar em 600 ppi.
  - **TIFF pesado demais?** No Illustrator, marque **"Compactação LZW"** ao exportar o TIFF. Sem ela,
    uma frente de 600 ppi passa de 700 MB.
  - **Ordem de preferência:** TIFF CMYK (exato), depois PNG com perfil ICC (próximo), depois PNG
    sem perfil (aproximado). O diálogo das folhas EPS diz qual conversão vai ser usada.

**Perfil de cor CMYK (Configurações).** Envie o `.icc`/`.icm` que o seu Corel usa. No Corel, o
nome aparece em *Ferramentas → Gerenciamento de cores → Configurações padrão* (ex.: Coated
FOGRA39, U.S. Web Coated (SWOP) v2, Japan Color 2001 Coated). O arquivo fica em
`C:\Windows\System32\spool\drivers\color`. O site confere se o perfil é CMYK antes de gravar.
Use o mesmo **perfil CMYK** e a mesma **finalidade de renderização** que aparecem no Corel
(*Ferramentas → Gerenciamento de cores*, aba Padrão): *Perceptual* ou *Colorimétrica relativa*. A
**compensação de ponto preto** é uma opção à parte; com o mecanismo "Microsoft ICM CMM" do Corel,
deixe-a desligada. Exemplo: Corel com "U.S. Web Coated (SWOP) v2" e "Colorimétrico relativo" →
envie o `USWebCoatedSWOP.icc` e escolha *Colorimétrica relativa*, sem compensação.

**Não achou o `.icc`?** O perfil "(Padrão)" do Corel fica dentro da instalação dele. Exporte
qualquer desenho do Corel em **TIFF** (ou JPG) com modo de cor **CMYK** e **"Incorporar perfil de
cor"** marcado e envie esse arquivo no lugar do `.icc`. O site tira de dentro dele o perfil exato
(tag ICC do TIFF ou segmentos `ICC_PROFILE` do JPG) e guarda só o perfil. O nome em negrito no
bloco deve mostrar o mesmo do Corel, por exemplo "U.S. Web Coated (SWOP) v2". O conversor (lcms-wasm, ~360 KB) é carregado só na hora de gerar a
folha.
- **Mangas**: uma arte só serve para **as duas** (menos arquivo no Drive). Se a manga direita
  for diferente, marque **"Manga direita com arte diferente"** e envie a dela.
- **Detalhe da manga** (TIFF CMYK ou PNG, com transparência): um elemento posicionado na manga, como o brasão (bandeira,
  símbolo da turma...). Também um só para as duas mangas; **"Detalhe diferente na manga
  direita"** libera um segundo arquivo.
- O **brasão em EPS** (entra intacto, vetorial).
- A **fonte** (`.ttf`/`.otf`) do nome e do número.

O selo mostra **pronto ✓** ou o que falta. Arquivos grandes vão ao Drive em partes de 20 MB.

### 3. Layout (aba **Artes**)

Em cima do molde de cada peça, marque o **brasão**, o **logo da empresa**, o **detalhe da manga**
(**+ Detalhe**) e as caixas do **nome** e do **número**. Brasão, logo e detalhe mantêm a proporção;
desmarque **"Manter proporção"** no painel para esticá-los na largura e na altura quando precisar
(arrastar, alça do canto ou X/Y/largura/altura em mm). A caixa é o **limite**: nome ou número
comprido **encolhe** (ou é **comprimido** na largura) e nunca sai dela. No texto: cor **CMYK**,
**contorno**, alinhamento, maiúsculas. Nos outros tamanhos as caixas acompanham a proporção do
molde (dá para ajustar um tamanho específico).

O layout **geral** vale para todos os times. Em **Editando**, escolha um **cliente** (ver
abaixo) ou um **time** para um **ajuste próprio** dele (**Voltar ao layout geral** desfaz).
**⬇ EPS de teste** baixa a peça aberta com o apelido e o número de teste, usando os arquivos do
time.

**Imagem própria** (ferramenta de imagem, no layout geral, num cliente ou num time): envie um
**PNG 600 dpi** ou um **EPS** — um patrocinador, um selo, um desenho — e posicione como o brasão
(proporção mantida, ou esticada). **Trocar imagem** no painel troca o arquivo; num cliente ou num
time, a troca vale só ali. O PNG sai convertido para CMYK na folha e o EPS entra intacto.

### Arte de uma camiseta só (time aberto → **Editar arte** → **Uma camiseta**)

Para quando **uma** camiseta da lista precisa ser diferente das outras do time — um logo a mais,
um elemento diferente, algo oculto. Na aba **Lista** do time, o botão **Arte** da linha abre o
editor já nela (ou escolha em **Uma camiseta** no Editar arte). O que mudar ou adicionar ali vale
**só para aquela camiseta**; o resto segue o time (ou a camiseta do goleiro, se ela for de
goleiro). O nome e o número dela aparecem de amostra no editor.

Na lista, a camiseta ganha o selo **arte própria**. Na **folha EPS** ela sai no mesmo arquivo do
time, com a sua versão (o aviso da geração diz quantas saíram assim). Fica em
`producao.individuais[id da camiseta]` do time (`layoutAjustes` e `elementosExtras`).

### Arte do cliente (aba **Artes** → Editando: **Cliente: …**)

Uma versão da arte que vale **só para os times daquele cliente** — os outros clientes nunca
recebem nada dela. Também se abre pelo botão **Arte do cliente** na aba **Clientes**. Serve para,
por exemplo, **tirar o logo** de um cliente, mudar a **cor ou o tamanho do nome**, ou
**acrescentar** uma imagem ou um texto só para ele.

Funciona como o ajuste de um time: nos elementos do layout geral, muda posição, estilo e
**ocultar**; e dá para adicionar elementos (selo *só do cliente*). A ordem fica:

**layout geral → arte do cliente → ajuste do time → goleiro**

Cada time do cliente ainda pode ajustar por cima (inclusive **mostrar de novo** algo que o cliente
ocultou). No editor do time, o que veio do cliente tem o selo *do cliente*, e o aviso do topo tem o
atalho **Editar a arte do cliente**. Fica em `clientes/{id}.arte` (`layoutAjustes` e
`elementosExtras`, os mesmos campos do time).

### Logo da empresa (aba **Configurações**)

O seu logo em **EPS**, o mesmo para todos os times, para usar como detalhe das camisetas. Na
aba Artes, **+ Logo** coloca uma caixa dele em qualquer peça (proporção mantida, ajuste por time
como o brasão). O EPS entra intacto na folha.

### Reforço de ombro (aba **Tamanhos**)

Cada camiseta leva na folha um **retalho de reforço de ombro**: uma tira de **25 mm** de largura,
em cor sólida, com a mesma faca de 3 mm das outras peças e o marcador da costureira
("TIME-TAM-Reforço de ombro").

- **Comprimento automático:** é a borda de cima do molde das **costas**, de uma cava à outra
  (ombro, gola e ombro), **+ 20 mm** de folga. O site segue o contorno do meio para fora e para onde
  a linha começa a descer forte, que é a cava. Cada campo da coluna **Reforço de ombro** mostra o
  valor calculado, apagado ("auto 437"). Para usar outra medida num tamanho, é só digitar o número.
  O reforço só fica de fora num tamanho que não tem molde das costas com contorno nem valor digitado
  (a geração avisa).
- **Cor:** a padrão fica logo abaixo da tabela, em CMYK %. Cada time pode ter a sua em
  **Arquivos de produção → Cor do reforço de ombro**, com o botão "Usar a padrão" para voltar.
  Tudo 0 = sem tinta.

### Etiqueta de tamanho (aba **Artes** → **Etiqueta**)

Uma **etiqueta modelo**, montada uma vez só e gerada sozinha para cada camiseta. Sai uma por
camiseta na folha, com a faca de 3 mm em volta.

- **Medidas e fundo:** sem nada selecionado, o painel mostra a largura e a altura (mm) e a cor de
  fundo (CMYK).
- **Elementos:**
  - **+ Tamanho**: o tamanho da camiseta (P, M, G…).
  - **+ Nome do time**.
  - **+ Nome / apelido**.
  - **+ Texto fixo**: escreva o texto no painel, por exemplo "LAVAR DO AVESSO".
  - **+ Logo** e **+ Brasão**.
- **Estilo dos textos:** usam a fonte do time e têm o mesmo painel de cor, contorno e alinhamento.
  No campo "Texto" dá para trocar o que cada um mostra.
- **Ver outro tamanho:** o seletor de tamanho do rodapé troca só o tamanho de amostra; a etiqueta
  tem o mesmo tamanho em todas as camisetas.
- **Ajuste por time:** como nas outras peças, em **Editar arte** do pedido.

A etiqueta só entra na folha quando tem pelo menos um elemento. A prévia "Arte" do time mostra o
reforço e a etiqueta do tamanho escolhido.

### Editar arte (time aberto → aba **Editar arte**)

O mesmo editor da aba Artes, travado no time aberto. O que mudar ali vale **só para este time**;
o resto continua seguindo a arte do cliente dele (se houver) e o layout geral:

- **posição e tamanho** de cada caixa (arrastar ou pelos campos);
- nos textos (nome e número): **tamanho da letra** (altura das maiúsculas, em mm), **cor** e
  **cor/espessura do contorno** (CMYK), alinhamento, espaço entre letras, maiúsculas e o que
  fazer com texto comprido;
- nas imagens (brasão, logo, detalhe): **manter proporção** ou esticar (o **detalhe da manga estica por padrão**, na largura e na altura, para a arte se adaptar à caixa);
- **Ocultar neste time** (ex.: um time sem o logo) — o elemento aparece apagado no editor.

A lista de elementos mostra os selos *posição do time*, *estilo do time* e *oculto*. **Voltar ao
layout geral** desfaz tudo daquele elemento; **Voltar só a posição** mantém o estilo. A folha
EPS, a prévia, o mockup e a prévia do cliente já saem com os ajustes (guardados em
`producao.layoutAjustes` do time).

### Prévia do time (time aberto → Arquivos de produção)

- **Arte (sem simulação)**: as peças planas, no formato do molde e com a arte recortada, como na
  folha de corte — gola em cima, mangas no meio, frente e costas embaixo.
- **Mockup**: a arte **vestida numa foto** de camiseta branca num manequim (vistas **Cena**, com a
  frente e as costas, **Frente** e **Costas**). Cada peça é deformada para a perspectiva da foto e
  multiplicada pelas sombras do tecido, então as dobras continuam aparecendo; a gola recebe a
  cor da arte da gola. **Baixar PNG** salva a imagem para mandar ao cliente. As fotos base ficam
  em `img/mockup/` e as regiões (corpo, mangas, gola) de cada foto em `js/mockup.js`.

### Mockup 3D

O mockup (prévia do time → **Mockup**, e as imagens da prévia do cliente) é montado em **3D** no
navegador, com a camiseta **gola V fantasma** gerada no Tripo (`img/mockup3d/camiseta-v.glb`, sem
manequim). A arte entra por
projeção (`js/mockup3d.js`): frente e costas de frente/de trás, mangas em volta do braço (o
detalhe segue a manga, sem espelhar) e a gola com a cor média da arte da gola.

- **Cena**: duas camisetas fantasma (uma de frente e outra de costas); **Frente** e **Costas**:
  uma camiseta. **🔄 Girar 3D** abre a camiseta para girar com o mouse/dedo.
- Sem WebGL (ou sem internet para o three.js), cai no mockup em foto (`js/mockup.js`).
- O three.js vem do jsDelivr (import map no `superadmin.html` e no `time.html`) e só é baixado
  quando o 3D é usado.
- **Trocar o modelo**: gere o GLB (camiseta branca lisa, simétrica, de frente), rode
  `node tools/simplificar-glb.mjs entrada.glb img/mockup3d/camiseta-v.glb 0.02` e ajuste as
  medidas em `CAL` no topo de `js/mockup3d.js` (altura do molde, eixo das mangas, cava, gola).

### Prévia para o cliente

Quando o time **não tem simulação nem arte postadas** (os campos de imagem do time), a página do
pedido e o card da loja mostram uma prévia montada com os arquivos de produção: os mockups
**Cena**, **Frente** e **Costas** e a **arte plana** das peças, com **"NOME"** e **"00"** de
exemplo, no tamanho base dos moldes. As imagens são PNGs enviados ao Drive e guardados em
`previaCliente` no time.

- No bloco da prévia do time (**Arquivos de produção**) há o botão **📤 Publicar prévia para o
  cliente** e a data da última publicação.
- Ela também é refeita **sozinha** alguns segundos depois de mudar os arquivos ou os ajustes de
  layout daquele time (só se o time não tiver imagens postadas). Mudanças no layout geral valem
  para todos os times e não disparam sozinhas: use o botão nos times que quiser atualizar.
- Imagens postadas à mão sempre têm prioridade.
- Junto com as imagens vão as **texturas das peças** (`previaCliente.texturas`): a página do pedido
  mostra o botão **🔄 Ver em 3D**, que abre a camiseta em 3D para o cliente girar (o 3D só é
  baixado ao tocar no botão; as texturas vêm pelo Apps Script).
- **Goleiro**: se o time tem a variante do goleiro (arquivos ou ajustes próprios), a prévia também
  gera as imagens e o 3D da camiseta do goleiro (`previaCliente.goleiro`), com a etiqueta
  **GOLEIRO** na imagem e a legenda "🧤 Goleiro — …" na galeria; no **Ver em 3D** o cliente troca
  entre **Camiseta** e **🧤 Goleiro**.

### Ferramentas do editor

- **Desfazer/refazer** (botões no topo, <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Y</kbd>), **copiar/colar/duplicar**
  (<kbd>Ctrl+C</kbd>/<kbd>V</kbd>/<kbd>D</kbd>), <kbd>Delete</kbd> apaga (no time: oculta só nele),
  setas movem 1 mm (<kbd>Shift</kbd>: 10 mm).
- **Camadas**: a lista mostra o que fica por cima primeiro; cadeado **trava** o elemento (não mexe ao
  arrastar) e, no time, o olho oculta. **Organizar**: alinhar na peça (esquerda, centro, direita, topo,
  meio, base) e a ordem das camadas.
- **Vários elementos de uma vez**: <kbd>Shift</kbd>+clique (no desenho ou nas Camadas), <kbd>Ctrl+A</kbd> ou
  arrastar um retângulo no fundo do palco. Arrastar qualquer um move todos; setas, duplicar, copiar/colar,
  excluir e travar valem para todos. O painel ganha **alinhar entre si** (bordas, centros) e **distribuir**
  na largura ou na altura (3 ou mais). Tudo isso grava uma vez só e volta com um só <kbd>Ctrl+Z</kbd>.
- **Guias magnéticas** ao arrastar e ao redimensionar (bordas e centro da peça e dos outros elementos;
  segure <kbd>Alt</kbd> para soltar livre) e **réguas** em mm.
- **Zoom** de 25% a 400%: botões, <kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd> ou <kbd>Ctrl</kbd>+rodinha (no ponto do
  mouse). Camadas: <kbd>]</kbd>/<kbd>[</kbd> (com <kbd>Ctrl</kbd>: para a frente/trás de tudo);
  <kbd>Ctrl+Shift+L</kbd> trava. A tecla <kbd>?</kbd> (ou o botão **?** no rodapé) mostra todos os atalhos.
- **Prévia ao vivo**: deslizantes (arco, itálico), números (giro, contorno, medidas) e cores mudam o
  desenho enquanto se mexe; grava ao soltar ou sair do campo.
- **Desempenho**: as atualizações do Firestore (de qualquer time, cliente ou tamanho) chegam juntas num
  redesenho só; o editor escondido não é redesenhado, e quando nada mudou em volta só o palco e o painel
  são refeitos. No pedido, o editor aberto é reaproveitado quando a tela do time é atualizada (não perde
  seleção, zoom nem rolagem).
- **Girar e espelhar** (campo em graus, ±90°, espelho horizontal/vertical ou a bolinha em cima da caixa).
- **Efeitos no texto**: arco (negativo curva para baixo), itálico, sombra e segundo contorno. Com arco ou
  itálico o texto é reencaixado e continua sem sair da caixa.
- **Cores**: o **conta-gotas** pega a cor de um ponto da arte (clique nele e depois no desenho); a amostra
  abre o seletor de cor. A cor vira CMYK pela conversão simples (K = 1 − máx(R,G,B)).

- **Dentro do pedido** (time aberto → **Editar arte**) valem as mesmas ferramentas. Além de ajustar os
  elementos do layout geral só para aquele time, dá para **adicionar elementos só dele** (nome, número,
  brasão, logo, detalhe), duplicar, copiar/colar e reordenar — eles aparecem nas Camadas com o selo
  **só do time** e não mudam os outros times. Do layout geral, <kbd>Delete</kbd> apenas oculta no time.
  No goleiro, a primeira mudança nos elementos do time copia a lista da camiseta comum para ele.

Giro, espelho, efeitos e cores saem iguais na prévia, no mockup e na folha EPS.

### Gerar (aba **Produção**)

**Folhas EPS (CMYK)** na leva (ou **Folha EPS** no bloco de um modelo) pergunta:

- **largura da folha/rolo** e **distância entre peças**;
- a **sangria** para fora da linha de corte (padrão 2 mm; 0 = a arte para exatamente no contorno);
- se o fornecedor deixa **girar** as peças (90° quando aproveitar melhor) ou não;
- a **resolução** das artes (600 dpi original, 300 ou 150 para prova);
- contorno do molde por cima/por baixo/fora, altura máxima por folha e o marcador da costureira.
- **Formato do arquivo: PDF** (padrão) ou EPS. O **PDF abre no Corel sem erros**; de lá,
  *Arquivo → Salvar como → CDR*, que é o formato que a gráfica pede. O CDR é um formato fechado do
  Corel e nenhum site consegue gravá-lo direto. No PDF:
  - cada arte entra **uma vez só** e é reaproveitada, com os mesmos valores CMYK do arquivo enviado;
  - o brasão, o logo e os moldes em EPS são convertidos para PDF no próprio navegador (Ghostscript)
    e entram como vetor.

  O arquivo costuma ficar menor que o EPS.
  - O PDF limita cada página a **200 polegadas (~5 m)**. Folhas mais altas que isso o Corel acusa
    como "arquivo corrompido". Por isso, no PDF, a folha de cada time é quebrada em **páginas de no
    máximo 5 m**, todas **no mesmo arquivo**.
- **Compatível com o Corel** (só no EPS, vem ligado). O EPS sai mais simples, porque o importador do Corel
  não aceita bem alguns recursos de PostScript nível 3:
  - cada arte entra no arquivo no ponto em que é desenhada, sem fluxo reaproveitável nem
    `resetfile`;
  - a transparência do detalhe e das imagens próprias vira um recorte vetorial, sem imagem com
    máscara (`ImageType 3`).

  Por isso o arquivo fica maior quando a mesma arte se repete muitas vezes. Desligado, a arte
  repetida entra uma vez só e o arquivo fica menor, o que funciona bem no Illustrator e nos RIPs.

Cada peça leva um **marcador para a costureira** dentro da área de impressão. Ele usa uma fonte
própria do site (`fonts/marcador.ttf`, DejaVu Sans Mono Bold — letra básica de largura fixa, licença livre), igual para todos os clientes, então sai mesmo em time
**sem fonte enviada** (sem nome e número na camiseta):
**`Time-Tamanho-Peça`** (ex.: `7B-P-Frente`), com **4 mm** de altura, centralizado a **1 mm da
borda de baixo do molde** (seguindo o contorno — barra curva, manga que afina —, sempre dentro da
área de impressão e fora da faca de 3 mm). Na **gola** o marcador vai na **lateral esquerda, na vertical** (lendo de baixo
para cima), também a 1 mm da borda e com 4 mm. Dá para desligar no diálogo.

**Metragem.** Ao gerar as folhas, o site guarda na leva o comprimento das folhas (metros lineares
do rolo) e mostra na aba Produção:
- **embaixo das quantidades do lote:** "📏 Metragem do lote: 12,40 m no rolo de 150 cm";
- **embaixo de cada "Modelo: … — N camiseta(s)":** a metragem só daquele modelo.

Gerar a folha de um modelo só atualiza só a metragem dele. Quando todos os modelos do lote já têm
folha gerada, a calculadora "📏 Impressão por metro" (Financeiro → Custos por lote) já vem com esse
total em "Metros do arquivo final".

Sai **um EPS por time** (camisetas avulsas vão para o time do mesmo modelo; os goleiros saem num
arquivo à parte). **Cada time é baixado separado, assim que fica pronto**, para o download ser mais
leve. Um time com várias folhas (altura máxima) sai num `.zip` só dele. Se o navegador perguntar,
permita vários downloads. O encaixe é por "melhor espaço livre" (MaxRects), com as maiores peças
primeiro.

Durante a geração, uma **janela de progresso** mostra:

- a **barra geral** (%) e o time da vez ("Time 2 de 5");
- a **etapa atual**, com a própria barra (baixando a arte, convertendo para CMYK, montando e
  escrevendo o arquivo);
- a **lista dos times**: na fila, gerando, pronto (nome e tamanho do arquivo, com **Baixar de
  novo**) ou de fora (e o motivo);
- os **avisos** num bloco no fim.

**Cancelar** para depois do time atual; os arquivos já baixados ficam.

**Todos os times juntos:** no diálogo, **Arquivos → Todos os times juntos** encaixa as peças de
todos os times da leva nas mesmas folhas, misturadas para gastar menos tecido. O marcador de cada
peça diz o time, o tamanho e a peça. No **PDF** sai um arquivo só, com páginas de até 5 m (limite do
formato). No **EPS** sai uma folha por arquivo, com até 45 m (o Corel não abre página maior), num
.zip quando são várias. Todas as artes ficam na memória ao mesmo tempo: em leva muito grande, gere
em 300 dpi.

**Colunas de 7 m (EPS para o Corel):** escolha **Arquivos → Colunas de 7 m** no diálogo. O site
junta todos os times e encaixa as peças em **colunas** da largura do rolo, com até 7 m de altura.
Cada **arquivo EPS** traz até 10 colunas lado a lado: abra no Corel e salve como CDR. A altura da
coluna, as colunas por arquivo e o espaço entre elas podem ser mudados no diálogo.

O site **calcula todas as colunas primeiro** e gera os PNGs. Depois, a janela mostra a lista dos EPS
(por padrão **um por coluna**, o mais leve para o Corel), com o tamanho de cada um. Clique em
**Baixar EPS** em cada coluna ou em **Baixar todos em sequência**. Cada EPS só é montado na hora do
clique, para não pesar a memória.

Cada coluna ganha um **PNG de conferência**, com as peças nas mesmas posições, as artes, os nomes,
os números e o marcador da costureira. Na pasta escolhida, os PNGs ficam ao lado dos EPS; nos
Downloads, vêm num .zip por arquivo.

Nesse modo o EPS é sempre "Compatível com o Corel". Esse formato repete a arte a cada peça, então o
arquivo fica grande: o diálogo sugere 300 dpi e avisa quando passa de ~1,5 GB.

**Cópia no Google Drive:** com **Guardar uma cópia no Google Drive** marcada (vem marcada), cada
arquivo gerado aqui também é enviado inteiro para `Interclasse Camisetas/Impressão/<lote> - <data
hora>`, além de ser baixado ou salvo na pasta. Os PNGs do modo colunas vão soltos. O card do lote
mostra **💾 Cópia no Drive** com os links e a pasta, para baixar depois. Se a cópia falhar, aparece um
aviso e o arquivo do computador continua valendo. Para isso, o Apps Script precisa estar na versão
`2026-10-09-copia` ou mais nova.

**Onde os arquivos ficam:** no Chrome e no Edge, o diálogo da geração tem **Salvar em → Escolher
pasta…**. Os arquivos (e o PDF da costureira) passam a ser gravados direto nessa pasta, e com a
opção marcada, numa subpasta com o nome do lote. A pasta fica lembrada neste computador; o navegador
pode pedir de novo a permissão a cada sessão. **Usar Downloads** volta ao normal. O Firefox não
permite escolher a pasta pelo site: nele os arquivos vão para Downloads. Para escolher a pasta a
cada arquivo, use Configurações → Downloads → "Sempre perguntar onde salvar arquivos".

### Geração na nuvem (☁️ Gerar na nuvem)

No diálogo das folhas, **☁️ Gerar na nuvem (salva no Drive)** faz a geração numa máquina do GitHub
Actions em vez de no navegador, então o computador não trava com lote grande. A máquina tem 16 GB de
memória e cada execução pode durar até 5 h.

Como funciona:
1. O site grava o pedido no Firestore (coleção `trabalhos`) e o Apps Script dispara o workflow
   `.github/workflows/gerar-folhas.yml`.
2. A máquina (`tools/nuvem/worker.js`) abre este mesmo site, entra com a conta da máquina e faz a
   mesma geração do botão.
3. Ela desenha uma **prévia PNG de cada folha** com o Ghostscript e envia tudo para o Drive, em
   `Interclasse Camisetas/Impressão/<lote> - <data hora>`.
4. O card do lote mostra o andamento (etapa e %) e, no fim, os arquivos, a pasta do Drive, as
   prévias e o link da execução no GitHub.

O que precisa estar configurado (uma vez):
- **Firebase → Authentication:** a conta `maquina.interclasse@gmail.com` (`MAQUINA_EMAIL` em
  `js/auth-admin.js`).
- **Firestore → Regras:** as de `firestore.rules`, com `ehMaquina()` e `trabalhos`.
- **GitHub → Settings → Secrets → Actions:** `MAQUINA_EMAIL`, `MAQUINA_SENHA` e `WORKER_TOKEN`.
- **Apps Script → Propriedades do script:** `GITHUB_TOKEN` (chave *fine-grained* com Actions: Read
  and write) e o mesmo `WORKER_TOKEN`. Confira rodando `testarNuvem`.

Se der erro, o card do lote mostra o motivo, e **Ver execução** abre o registro completo no GitHub.

### PDF da costureira (aba **Produção**)

O botão **PDF da costureira** na leva gera **um PDF geral**, em A4 em pé, para a montagem. Ele não
é separado por turma:

- **Página 1 (resumo):** a quantidade por tamanho de cada modelo e o total da leva.
- **Uma página por modelo** (os goleiros têm página própria, com o selo **GOLEIRO**):
  - a quantidade por tamanho do modelo;
  - as observações de montagem, só as que valem (manga direita diferente, detalhe diferente,
    comprimentos do reforço de ombro, medidas da etiqueta, camisetas com arte própria);
  - a **simulação da cena** em cima, como referência de montagem;
  - as **peças sem simulação** embaixo (arte plana no molde, com o reforço e a etiqueta).
- **No fim, a lista de todas as camisetas:** modelo, tamanho, número, apelido e nome. As camisetas
  com arte própria aparecem marcadas com `*`.

As imagens usam o tamanho base (ou o mais pedido do modelo), com "NOME" e "00" de exemplo, e vão em
JPEG para o arquivo ficar leve. Durante a geração aparece a mesma janela de progresso das folhas
EPS.

### Como o arquivo é feito

- EPS enviados (moldes, brasão e logo) entram **intactos**, embutidos no arquivo.
- A arte, o brasão, o logo e os textos de cada peça ficam **recortados no contorno do molde**
  (com a sangria escolhida).
- A **faca** (linha de corte) tem sempre **3 mm de espessura, toda para fora** do contorno do
  molde — não cobre a arte nem o marcador. Vai por cima ou por baixo da arte (ou fica de fora),
  conforme a opção. A **distância entre peças** conta a partir da borda de fora da faca. Um molde
  sem contorno lido sai com a linha do próprio EPS (o aviso manda **Reler contornos**).
- As artes PNG são lidas **linha a linha** (uma arte de 600 dpi não caberia na memória do
  navegador inteira) e convertidas para **CMYK** com a fórmula simples (K = 1 − máx(R,G,B)); a
  transparência vira máscara (menos de 50% de opacidade não imprime). Cada arte entra **uma vez**
  por arquivo, mesmo aparecendo em várias camisetas. Tons muito saturados podem ficar um pouco
  diferentes de uma conversão com perfil ICC.
- PostScript nível 3. Em 600 dpi o arquivo fica grande (centenas de MB numa leva cheia); o site
  avisa acima de ~500 MB — gere em 300 dpi se o programa não abrir.

Os arquivos ficam no seu **Google Drive**, pelo mesmo Apps Script das imagens — **reimplante o
script** com o `Codigo.gs` atual (ver [`apps-script/README.md`](apps-script/README.md)) e publique
o `firestore.rules` atualizado (`config/moldes` e `config/layout`).

## Tamanhos disponíveis

Tamanhos padrão (usados enquanto nada foi salvo no painel):

- Infantil: 10, 12, 14, 16
- Normal: P, M, G, GG
- Plus Size: G1, G2, G3, G4

Para alterar essa lista, use a seção **Tamanhos de camiseta** no painel administrativo (`admin.html`): dá para criar/remover grupos, adicionar/remover tamanhos e restaurar o padrão. O que for salvo fica em `config/tamanhos` no Firestore e passa a valer no cadastro de todos os times. O array `TAMANHOS_PADRAO` em `js/utils.js` continua servindo como fallback caso nada tenha sido salvo ainda.

### Imagem de referência de medidas (por grupo)

Cada grupo (Infantil, Normal, Plus Size…) pode ter uma **imagem de referência de medidas**
— normalmente a tabela de medidas daquele grupo. Ela é enviada no próprio grupo, na aba
**Tamanhos**, e fica guardada em `config/tamanhos` (campo `imagemUrl` do grupo).

- Precisa da URL do Apps Script configurada (a mesma das imagens da camiseta).
- O envio para o Drive acontece na hora, mas o vínculo com o grupo **só vale depois de
  clicar em "Salvar tamanhos"** — o botão salva o editor inteiro de uma vez.
- Na página de cada pedido, essas imagens entram na **galeria do topo**, logo depois da
  simulação e da arte, com o nome do grupo e seus tamanhos na legenda. Grupos sem imagem
  simplesmente não aparecem.
- A tabela de medidas **nunca** recebe marca d'água: ela é informação para o aluno escolher
  o tamanho.

> **Importante:** o painel grava em `config/geral` e `config/tamanhos`. Se você configurou o Firestore antes desta versão, republique as regras (`firestore.rules`) no console do Firebase — a versão anterior bloqueava toda escrita em `config/`.

## Pagamento por PIX

Nos times com o **pedido fechado**, cada linha (ainda não paga) ganha um botão **"Pagar"** que abre o pagamento PIX com o valor da camiseta. Para pagar várias de uma vez, use o [carrinho](#carrinho-pagar-várias-camisetas-de-uma-vez) — sem login, sem cadastro.

Para configurar, entre no **Super Admin → Pagamento (PIX)** e preencha:

- **Chave PIX** — e-mail, telefone, CPF/CNPJ ou chave aleatória da conta que vai receber.
- **Nome do recebedor** (máx. 25 caracteres) e **Cidade** (máx. 15) — como no seu cadastro bancário.
- **Preço por grupo de tamanho (geral)** — um valor para cada grupo (ex.: Normal R$ 45, Plus Size R$ 55). O valor cobrado em cada linha é o do grupo do tamanho daquele aluno. Se um grupo ficar sem preço, o PIX é gerado sem valor (o pagador digita no app). Esse é o preço **padrão**, usado por todos os times que não tiverem um preço próprio — ver [Preço personalizado por time](#preço-personalizado-por-time).

### Preço personalizado por time

Dá para cobrar um valor diferente em um time específico (patrocínio, tecido
diferente, time que fechou em outra data…), sem mexer no preço dos outros. Para um
cliente inteiro, veja [Preço por cliente](#preço-por-cliente).

1. No **Super Admin → Inicial**, abra o time → **Configuração** → **Tabela especial de preço**.
2. Preencha só os grupos que devem mudar (ex.: Normal R$ 50) e clique em **Salvar preços do time**.
3. Os grupos deixados **em branco** continuam usando o preço geral da aba Pagamentos — cada campo mostra qual é esse valor ("Geral: R$ 45,00").

O botão **"Usar a tabela geral"** apaga os preços próprios do time de uma vez.
Ao excluir um time, os preços dele são apagados junto.

O preço personalizado vale em todo o sistema:

- no **PIX** (estático e Mercado Pago) gerado na página do time — o valor no botão "Pagar" já é o do time;
- no **Financeiro** inteiro (previsto, recebido, a receber, extrato, DRE, rentabilidade por time);
- na página do pedido, numa linha logo abaixo do status ("Valor da camiseta — Normal: R$ 50,00 · …").

Para conferir tudo de uma vez, a aba **Pagamentos** tem a tabela **"Preço em vigor por time"**:
uma linha por time, uma coluna por grupo, com os preços próprios em destaque e os da tabela
geral em cinza.

### Preço por cliente

Para um cliente inteiro (uma escola, uma empresa) pagar um valor diferente, sem configurar
time por time: **Super Admin → Clientes** → no card do cliente, **Preço da camiseta para este
cliente**. Preencha os grupos que mudam e clique em **Salvar preços do cliente**.

A ordem é, grupo a grupo: **tabela geral → preço do cliente → preço do time**. Um time com
tabela especial própria ainda ganha do preço do cliente; os campos em branco usam o nível de
baixo (cada campo mostra qual: "Cliente: R$ 42,00" ou "Geral: R$ 50,00"). Vale no PIX, no
Mercado Pago, no carrinho e no Financeiro. A tabela **"Preço em vigor por time"** (aba
Pagamentos) marca os times com preço *do cliente* e com preço *próprio*.

### Preço especial de uma camiseta

Para vender **uma unidade** por um valor diferente (desconto, irmão, bolsista, combinado
com alguém): Super Admin → abra o time → aba **Lista** → na coluna **Pagamento** de cada
camiseta, logo abaixo da forma de pagamento, há o campo **R$**. Preencha o valor e saia do
campo: aquela camiseta passa a ser vendida por esse valor. Em branco, vale o preço do
tamanho (o número em cinza no campo). O campo fica roxo quando a camiseta tem preço especial.

O valor vale em tudo:

- no **pagamento** (botão *Pagar* da linha, carrinho, PIX e Mercado Pago);
- no **Financeiro** inteiro: previsto, recebido, a receber, extrato, **custos e lucros**, o
  **DRE** (receita, lucro, margem, ticket médio e a rentabilidade por time e por grupo) e as
  Movimentações. O custo da camiseta continua o do tamanho, então o lucro dela muda junto.

Mudar o valor de uma camiseta **já paga** pede confirmação, porque altera o recebido e o
lucro. Para uma cortesia (sem receita, só custo), use a forma **Interno (só custo)**. O valor
fica no documento de preços do time (`precos/time_ID`, campo `porAluno`), com o mesmo
sigilo dos outros preços especiais.

### Sigilo dos preços especiais

O preço combinado com um cliente **não aparece para os outros**:

- Na **loja** (`index.html`), o card de um time com preço especial (do cliente ou do time)
  fica **sem preço** na vitrine de todos. O valor só aparece no card quando a loja está
  filtrada pelo próprio cliente — o link `index.html?cliente=ID` que você manda a ele — e na
  página do pedido.
- Os valores ficam na coleção `precos` do Firestore (documentos `cliente_ID` e `time_ID`). As
  regras deixam ler **um** documento pelo id (a página do pedido precisa do preço dela), mas
  só a conta administradora consegue **listar** a coleção. Então nem pelas ferramentas do
  navegador alguém consegue ver os preços de todos os clientes. O cliente e o time guardam só
  a marca `temPrecoEspecial`, sem o valor.
- Antes, os preços por time ficavam em `config/geral` (`precosPorTime`), que qualquer um
  consegue ler. Ao abrir o Super Admin, o painel **move esses preços para a coleção nova
  sozinho** e apaga o campo antigo.

> Depois de atualizar: **republique o `firestore.rules`** no console do Firebase (sem isso a
> tabela de preço mostra um aviso e a mudança de lugar dos preços fica para depois). Se você
> usa o Mercado Pago, confira se a Vercel publicou o backend novo (`mp-backend`) — ele
> passou a ler a coleção `precos`. Se o projeto da Vercel está ligado ao GitHub, isso
> acontece sozinho quando o `main` é atualizado.

### Carrinho: pagar várias camisetas de uma vez

Quem vai pagar não precisa fazer uma cobrança por camiseta. Na lista do pedido, cada
camiseta ainda não paga tem a caixinha **"somar"** na coluna **Carrinho**: marque quantas
quiser e a barra no rodapé mostra a quantidade e o total, com o botão **Pagar**.

**O carrinho vale para o site inteiro, não para um time só.** Um responsável com filhos em
times diferentes abre o pedido de cada time, marca as camisetas de cada um e paga **tudo
junto**: a barra acompanha entre as páginas e mostra de quantos times é o carrinho. A barra
aparece também na tela inicial, com um botão que leva de volta ao pagamento.

- **Sem login e sem cadastro.** O carrinho é só uma lista guardada no navegador de quem
  está pagando (`localStorage`), então cada pessoa tem o seu: dois pais pagando pelo mesmo
  link, cada um no seu celular, não se atrapalham. Ele sobrevive a recarregar a página e
  some sozinho quando as camisetas são pagas.
- **PIX (padrão):** sai **um** QR Code / copia e cola com a **soma** das camisetas
  escolhidas, mesmo que sejam de times diferentes (cada uma pelo preço do seu time). O
  botão **"Já paguei as N camisetas"** avisa a organização de todas de uma vez — elas ficam
  *Aguardando confirmação* na lista de cada time, e você confirma no Super Admin.
- **Mercado Pago (opcional):** sai **uma** cobrança com um item por camiseta — o pagador vê
  a lista na tela do Mercado Pago. Quando o PIX cai, o webhook marca **todas** como pagas,
  em todos os times envolvidos.
- O botão **Pagar** de cada linha continua ali para quem quer pagar só aquela camiseta.
- Uma camiseta só entra no carrinho se puder ser paga agora: pedido na fase de pagamento,
  nem suspenso nem bloqueado, ainda não paga e **sem ajuste pendente** (ajuste em aberto
  trava o pagamento, como antes).
- O carrinho é **reconferido no banco** ao abrir a página e antes de cobrar: o que mudou de
  situação (pagou por outro caminho, ganhou um ajuste, o pedido mudou de etapa) sai da lista
  com um aviso, e preço/tamanho são atualizados. Ninguém paga um valor desatualizado.

> Com o Mercado Pago ligado, a lista de camisetas de cada cobrança — com o time de cada uma
> — fica em `cobrancas` no Firestore, porque o campo de referência do Mercado Pago é curto
> demais para levar todos os ids. Essa coleção é **fechada para o site**
> (`firestore.rules`): só o backend escreve e lê nela, pelo Admin SDK. Cobranças criadas
> antes desta versão continuam sendo reconhecidas.

### Juntar cobrança (professores e outros pagamentos em grupo)

Para cobrar **várias camisetas de uma vez** — as dos professores, espalhadas por vários times,
por exemplo — use **Super Admin → Financeiro → Juntar cobrança**:

1. **Filtre**: começa em *Só professores* (camisetas marcadas como 🎓 Prof); *Todas em aberto*
   mostra todas as não pagas. Dá para escolher um time e buscar por nome, número ou time. Só
   aparecem camisetas não pagas e sem aviso de pagamento (as que avisaram ficam em *A receber*).
2. **Marque** as camisetas que vão na mesma cobrança (a caixinha do cabeçalho marca todas as da
   lista). O quadro mostra o **total**, quantas camisetas e de quantos times. A seleção não se
   perde ao trocar o filtro.
3. **Envie**: *Enviar no WhatsApp* abre a conversa com a mensagem pronta — a lista, o total, o
   **link de pagamento** e o **PIX copia e cola da soma**. Com o WhatsApp em branco, você escolhe
   o contato (ou um grupo) no próprio WhatsApp. Também dá para só *Copiar mensagem* ou
   *Copiar link de pagamento*.
4. Se pagarem por fora (dinheiro, ou PIX direto pelo código da mensagem), **Marcar como
   pagas…** registra todas as selecionadas de uma vez.

**Desconto manual:** com as camisetas marcadas, digite o desconto em **R$** ou **%** — a prévia
mostra o total novo — e toque em **Aplicar desconto**. O desconto é repartido entre as marcadas
na proporção do preço de cada uma (os centavos do arredondamento ficam na última) e gravado
como o **preço especial** de cada camiseta, o mesmo campo *R$* da lista do time. Por isso ele
vale em tudo: na mensagem, no link, no PIX, no Mercado Pago e no Financeiro. As camisetas com
desconto aparecem com a marca *especial*; **Voltar ao preço normal** tira o preço especial das
marcadas. Aplique o desconto **antes** de enviar a mensagem.

O **link de pagamento** (`time.html?id=…&cobrar=time/camiseta,…`) abre o
[carrinho](#carrinho-pagar-várias-camisetas-de-uma-vez) de quem recebeu já com exatamente
essas camisetas e o pagamento aberto — PIX com o botão "Já paguei" ou Mercado Pago com
confirmação automática, como qualquer carrinho. Ele leva só os ids: nome, preço e se ainda dá
para pagar vêm do banco na hora. O link só leva camisetas de pedidos **na fase de pagamento** e
sem ajuste em aberto; as outras ficam marcadas como *fora do pagamento* e a mensagem avisa quais
o link cobra (o PIX copia e cola da mensagem cobra a soma de todas).

### Status de pagamento

Cada aluno tem um status: **Pendente**, **Aguardando confirmação** ou **Pago (PIX/dinheiro)**.

- **Pagamento em dinheiro:** você marca manualmente no Super Admin, na lista do time (aba **Inicial** → abra o time → aba **Lista**), pelo seletor de pagamento de cada linha.
- **Pagamento por PIX:** como o PIX estático não avisa o site automaticamente, o pagante clica em **"Já fiz o pagamento"** no modal do PIX (fica *Aguardando confirmação*); você confere na sua conta e confirma marcando **Pago (PIX)** no seletor. Se ele pagou várias de uma vez pelo [carrinho](#carrinho-pagar-várias-camisetas-de-uma-vez), todas ficam aguardando juntas — confirme uma a uma na lista.
- O CSV exportado inclui as colunas `Pago` e `Forma Pagto`.

### Confirmação automática (Mercado Pago) — opcional

Dá para o status virar **Pago** sozinho quando o PIX cai, sem clique. Para isso há um backend
serverless em [`mp-backend/`](mp-backend/README.md) (roda de graça na Vercel, sem cartão) que
cria a cobrança no **Mercado Pago** e recebe o **webhook** de confirmação, gravando o
pagamento no Firestore.

- Ative em **Super Admin → Pagamentos** marcando "Ativar confirmação automática (Mercado
  Pago)" e informando a URL do backend na Vercel. O passo a passo completo (Mercado Pago,
  service account do Firebase e deploy na Vercel) está em `mp-backend/README.md`.
- **Desligado** (padrão), continua tudo como antes: PIX estático direto (grátis, sem taxa) +
  auto-declaração + confirmação manual.
- **Ligado**, o Mercado Pago cobra ~0,99% por PIX recebido e o dinheiro passa pela conta MP.

O Super Admin é organizado em abas: **Inicial** (criar times e lista de times), **Clientes**, **Kanban**, **Produção**, **Financeiro**, **Tamanhos**, **Pagamentos** e **Configurações** (gerais + exportar). A barra de identificação e as abas ficam **fixas no topo** enquanto você rola a página, então dá para trocar de aba de qualquer altura, sem voltar até o começo (em telas estreitas, as abas rolam para o lado).

Detalhes técnicos:

- O código PIX ("copia e cola") é gerado **no próprio site** (padrão EMV/BR Code do Banco Central, com CRC16) — nenhum dado de pagamento passa por terceiros.
- A **imagem** do QR Code é renderizada por um serviço externo (`api.qrserver.com`) apenas para desenhar o quadradinho; se preferir 100% offline, dá para trocar por uma biblioteca embutida — é só pedir.
- Os dados de pagamento ficam em `config/geral` (só o admin grava; leitura é pública, como o resto).

## Imagens da camiseta (Google Drive)

Cada time pode ter **duas imagens** de referência, que aparecem na página do time (e a
primeira delas também no card da tela inicial):

- **Simulação na camiseta** (campo `imagemUrl`) — a foto/mockup do que será produzido.
- **Arte (sem simulação)** (campo `arteUrl`) — a arte pura, do jeito que foi desenhada, sem
  a camiseta em volta.

As duas são independentes: dá para ter só uma, as duas ou nenhuma. Se o time tiver apenas a
arte, ela é usada como capa no card da tela inicial. Como o Firebase Storage exige plano pago,
as imagens ficam no **seu Google Drive** via um **Google Apps Script** gratuito.

Na página do pedido elas ficam numa **galeria deslizante** junto com as imagens de medidas
de cada grupo de tamanhos (ver [Imagem de referência de medidas](#imagem-de-referência-de-medidas-por-grupo)):
arrasta para o lado no celular, setas no computador.

- Publique o Apps Script e cole a URL em **Super Admin → Configurações**. Passo a passo em
  [`apps-script/README.md`](apps-script/README.md).
- Depois, em cada time (Super Admin → Inicial), use **"Enviar simulação da camiseta"** e/ou
  **"Enviar arte (sem simulação)"**.
- No Firestore fica guardada só a **URL** de cada imagem; os arquivos ficam no seu Drive
  (`camiseta-<time>.jpg` e `arte-<time>.jpg`).
- A **marca d'água de referência** é um único interruptor por time e vale para as duas
  imagens. Ela é apenas uma camada sobreposta na exibição — os arquivos enviados não são
  alterados.
- Na página do pedido, **clicar em qualquer imagem abre ela ampliada** (fecha no ×, clicando
  fora ou com Esc; passa de uma para outra pelas setas na tela ou pelas setas ← → do
  teclado). A marca d'água acompanha a ampliação, então ampliar não é um jeito de contornar
  a proteção.

## Limitações conhecidas

- A **senha do time** e o **contato do representante** (nome e WhatsApp) ficam em `turmas/ID/privado/acesso`, que só a conta administradora lê. A senha é conferida pelas regras do Firestore (o site grava a senha digitada em `turmas/ID/sessoes/UID` e a gravação só passa se ela estiver certa), então não dá mais para descobri-la lendo o banco. Os times antigos são migrados sozinhos na primeira vez que o Super Admin abre depois de publicar o `firestore.rules` novo.
- A lista de camisetas (nomes dos estudantes) continua com leitura pública: é ela que permite a conferência e o pagamento pelo link do pedido. Não cadastre informações sensíveis além do necessário para o pedido.
- A separação por cliente é **organizacional**, não é controle de acesso: a leitura continua pública, então quem tiver o link consegue abrir a lista de clientes e ver os times de qualquer um deles. Ela serve para organizar o trabalho (e os relatórios) de cada cliente, não para esconder um cliente do outro.
- Exclusão de aluno **pelo representante** (na página do time) é sempre "suave" (o registro fica marcado como removido, mas não desaparece do banco) — isso é proposital, para evitar perda de dados por engano.
- No Super Admin dá para **editar** (nome e senha) e **excluir** um time. A exclusão do time é definitiva: apaga o time e todas as camisetas cadastradas nele (essa exclusão de verdade só é permitida para a conta administradora).
- O plano gratuito do Firebase (Spark) é mais do que suficiente para o volume de um interclasse escolar.
