# NEXUM PROJECTION

**Projetando experiências, conectando conhecimento.**

Sistema para projeção de palestras e eventos: modo apresentador para o professor, controle da sala para a organização, telas de projeção e TV de retorno sincronizadas em tempo real.

## O que faz

- **Professor:** slide atual, próximo slide, anotações, caneta, ponteiro, tela preta/espera, mostrar a própria tela e controle pelo celular (QR code).
- **Organização (gestor):** painéis com login próprio, programação da sala (check-in, palestra, coffee break), cronômetro, pausas, música ambiente, QR code na tela, apresentação na tela (PDF, imagem ou vídeo do repositório, automática ou manual, em loop ou parada — por cima de tudo ou no lugar da tela de espera), vídeos do repositório, mensagens e alertas na TV de retorno, lixeira, histórico e PDF final.
- **Telas:** projeção por link (sem senha), em quantos computadores quiser, e TV de retorno para o palestrante.
- Funciona no computador, no tablet e no celular.

## Como funciona

Site estático (GitHub Pages) + [Supabase](https://supabase.com) (banco de dados, arquivos e tempo real).
As regras de acesso ficam nas funções do banco (`supabase/instalar.sql`); o site usa só a chave pública.

Para publicar, siga o [PUBLICAR.md](PUBLICAR.md).
