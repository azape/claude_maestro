# Contributing to Maestro

[Português (Brasil)](#contribuindo-com-o-maestro)

Thanks for helping. Maestro follows a simple branch flow:

- **`desenv`** is the development branch and the default branch. **Open every pull request against `desenv`**, from a fork or from a branch named after the issue (for example `fix-countdown`).
- **`staging`** and **`main`** only receive promotions made by the maintainers (`desenv` to `staging`, then `staging` to `main`). Direct pushes are blocked, and pull requests to these branches from anywhere else fail an automatic check and cannot be merged.
- `main` is what the Claude plugin directory and the releases are built from.

Before opening a pull request:

1. Run `claude plugin validate .` and `claude plugin test .` in the repository root.
2. If the change alters behavior, add an entry to `CHANGELOG.md` (in Portuguese is fine; English is welcome too).
3. Keep the plugin self-contained: no network calls, no telemetry, no new dependencies without discussing them in an issue first. See "Data and privacy" in the [README](README.md).

By contributing, you agree that your contribution is licensed under the [MIT license](LICENSE).

---

# Contribuindo com o Maestro

Obrigado por ajudar. O Maestro segue um fluxo simples de branches:

- **`desenv`** é a branch de desenvolvimento e a branch padrão. **Abra todo pull request para a `desenv`**, a partir de um fork ou de uma branch com o nome da tarefa (por exemplo `fix-contagem`).
- **`staging`** e **`main`** só recebem promoções feitas pelos mantenedores (`desenv` para `staging`, depois `staging` para `main`). Push direto é bloqueado, e pull requests para essas branches vindos de qualquer outro lugar falham numa checagem automática e não podem ser mesclados.
- A `main` é a base do diretório de plugins do Claude e das releases.

Antes de abrir um pull request:

1. Rode `claude plugin validate .` e `claude plugin test .` na raiz do repositório.
2. Se a mudança altera comportamento, adicione uma entrada no `CHANGELOG.md`.
3. Mantenha o plugin autocontido: sem chamadas de rede, sem telemetria e sem novas dependências sem discutir antes numa issue. Veja "Dados e privacidade" no [README em português](README.pt-BR.md).

Ao contribuir, você concorda que a sua contribuição é licenciada sob a [licença MIT](LICENSE).
