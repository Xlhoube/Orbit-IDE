# Como gerar o executável nativo (.exe / .dmg / .AppImage) do Orbit IDE

O projeto já inclui os arquivos nativos do Electron em `electron/main.cjs`, `electron/preload.cjs` e a configuração `electron-builder.json`.

## Passo a passo no seu computador

1. Baixe ou clone este projeto no seu computador (Windows, macOS ou Linux com Node.js 20+).
2. Instale as dependências do projeto e as ferramentas de empacotamento desktop:

```bash
npm install
npm install -D electron electron-builder
```

3. Gere o executável para o seu sistema operacional:

```bash
npm run desktop:dist
```

Os arquivos compilados serão gerados na pasta `release/`:
- **Windows:** instalador `.exe` e versão portátil `.exe`
- **macOS:** imagem `.dmg`
- **Linux:** `.AppImage`

## Recursos extras no modo Executável

- **Pasta local nativa:** abre qualquer pasta do computador sem restrições de iframe e salva as edições direto no disco.
- **Janela Gemini Web integrada:** o modo **Gemini Web** abre uma janela nativa do `gemini.google.com` com login persistente, envia o prompt com um clique e lê a resposta de volta para aplicar os diffs automaticamente no editor.
