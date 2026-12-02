# Publicar o NEXUM PROJECTION (grátis): Supabase + GitHub Pages

- **Supabase** guarda tudo (logins, painéis, slides, arquivos) e faz o tempo real.
- **GitHub Pages** mostra o site.
- Os dois são gratuitos e ficam ligados 24 horas, sem depender do seu computador.

Tempo: cerca de 30 minutos.

---

## Parte 1 — Supabase (banco de dados)

1. Acesse **supabase.com** e clique em **Start your project**. Entre com uma conta do GitHub ou com e-mail.
2. Clique em **New project**:
   - **Name:** `nexum-projection`
   - **Database Password:** crie uma senha forte e guarde (não é a senha do site).
   - **Region:** **South America (São Paulo)**
   - Plano **Free**. Clique em **Create new project** e espere 1 a 2 minutos.
3. No menu da esquerda, abra **SQL Editor** › **New query**.
4. Abra o arquivo **`supabase/instalar.sql`** desta pasta (no Bloco de Notas), copie **tudo**, cole no SQL Editor e clique em **Run**.
   - No fim deve aparecer: *"NEXUM PROJECTION instalado…"*.
5. Ainda no SQL Editor, apague o texto, escreva o comando abaixo (com o login e a senha que **você** quer para o gestor) e clique em **Run**:
   ```sql
   select nx_criar_gestor('seu.login', 'sua senha');
   ```
   Esse mesmo comando troca a senha do gestor se você esquecer.
6. Pegue o endereço e a chave pública: clique em **Connect** (no alto) ou em **Project Settings › API** e copie:
   - **Project URL** (algo como `https://abcdxyz.supabase.co`)
   - a chave **publishable** (ou **anon public**).
   - **Nunca** use a chave **secret** / **service_role**.
7. Confira o tempo real: em **Realtime › Settings**, deixe **"Allow public access"** ligado (já vem ligado).

## Parte 2 — Ligar o site ao Supabase

Abra o arquivo **`js/config.js`** desta pasta no Bloco de Notas e troque:
- `COLE_AQUI_O_PROJECT_URL` pelo **Project URL**;
- `COLE_AQUI_A_CHAVE_PUBLICA` pela chave **publishable/anon**.

Salve. (Ou me mande os dois no chat, que eu preencho.)

## Parte 3 — GitHub Pages (o site)

1. Acesse **github.com** e crie uma conta (se ainda não tiver).
2. Clique em **+** (no alto) › **New repository**:
   - **Repository name:** `nexum-projection`
   - Deixe **Public** (o GitHub Pages grátis exige repositório público; não há senhas no código).
   - Clique em **Create repository**.
3. Na página que abrir, clique no link **"uploading an existing file"**.
4. Abra esta pasta no Windows, selecione **tudo o que está dentro dela** (pastas `css`, `img`, `js`, `supabase`, `vendor`, os arquivos `.html`, `.nojekyll` e estes textos) e **arraste** para a página do GitHub.
   - Se o `.nojekyll` não aparecer no Windows, ative **Exibir › Itens ocultos**.
5. Espere carregar e clique em **Commit changes**.
6. Vá em **Settings › Pages**:
   - **Source:** *Deploy from a branch*
   - **Branch:** `main` e `/ (root)` › **Save**.
7. Em 1 a 2 minutos aparece o endereço do site, por exemplo:
   **`https://seu-usuario.github.io/nexum-projection/`**
   Abra, entre com o login do gestor e pronto.

---

## Limites do plano grátis

- **Arquivos de até 50 MB** cada e **1 GB** no total. Vídeos maiores: use link do YouTube ou do Vimeo (pelo repositório ou em "Adicionar conteúdo").
- **PowerPoint:** envie como PDF (no PowerPoint: *Arquivo › Exportar › PDF*). As anotações do palestrante podem ser digitadas no painel.
- **O Supabase "dorme" depois de 7 dias sem uso.** Para acordar: entre em supabase.com, abra o projeto e clique em **Restore project** (leva 1 a 2 minutos). Usando o site pelo menos uma vez por semana, ele não dorme.
- **"Mostrar minha tela":** funciona pela internet na maioria das redes; em redes muito fechadas (hotel, empresa) pode falhar.
- **Liberar espaço:** apague slides antigos de vez (aba Painéis › Excluir todos os slides › Apagar de vez).

## Atualizar o site depois

Quando eu fizer melhorias, você envia de novo os arquivos que mudaram pelo **Add file › Upload files** do repositório. Se o `instalar.sql` mudar, rode-o de novo no SQL Editor (ele não apaga os dados).
