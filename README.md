# Rails Reference Lookup

Look up references to Rails Active Record fields and Ruby/Rails methods from VS Code.

## How to Use

1. Open a Rails project in VS Code.
2. Right-click in a Ruby, ERB, Haml, or Slim file.
3. Choose **Rails: Lookup References**.

For Active Record fields, the command uses `db/schema.rb` as the source of truth.

- If your cursor is on a known field name, references for that field are shown immediately.
- If you run it from a model file, you get a field picker for that model's table.
- If the extension cannot infer a model/table, you get a picker with all fields from `db/schema.rb`.

You can also use VS Code's native **Go to References** / **Peek References** action on a known field word in Ruby or ERB files.

## Shift+F12 / Go to References

This extension registers a VS Code reference provider and, by default, binds **Shift+F12** in Ruby, ERB, Haml, and Slim files to its own Rails lookup command:

- Active Record field names are matched against `db/schema.rb`.
- Ruby method-like identifiers are found with a lightweight text search for definitions, calls, symbols, strings, and `send`.
- In `.rb` files, method fallback also matches exact bare word occurrences, so Ruby-to-Ruby command-style calls without parentheses are included.

The method lookup is intentionally heuristic. For precise Ruby type-aware references, use Ruby LSP or Solargraph alongside this extension.

If you want Ruby LSP or another extension to own **Shift+F12**, set `railsFieldReferences.overrideShiftF12` to `false`. The command remains available from the context menu and Command Palette.

## Diagnostics

Use **Rails: Diagnose Reference Lookup at Cursor** from the Command Palette or editor context menu if lookup does not behave as expected. It prints the current language mode, cursor word, schema status, inferred model table, and match counts to the **Rails Reference Lookup** output channel.

## Install Locally

Package the extension into a `.vsix` file:

```sh
npm install
npm run package
```

Then install it in VS Code:

```sh
code --install-extension rails-reference-lookup-0.0.1.vsix
```

You can also install it from the Extensions view with **Views and More Actions...** > **Install from VSIX...**.

## Develop

Open this folder in VS Code and press `F5` to start an Extension Development Host.

## What It Searches

By default it searches:

- `app/**/*.rb`
- `app/**/*.erb`
- `app/**/*.haml`
- `app/**/*.slim`
- `config/**/*.rb`
- `db/**/*.rb`
- `lib/**/*.rb`
- root-level `*.rb`, `Gemfile`, `Rakefile`, `config.ru`, `bin/*`, and `lib/**/*.rake`
- `spec/**/*.rb`
- `test/**/*.rb`

You can adjust this in VS Code settings with:

- `railsFieldReferences.includeGlobs`
- `railsFieldReferences.excludeGlob`
- `railsFieldReferences.enableRubyMethodReferences`
- `railsFieldReferences.overrideShiftF12`

## Notes

This is intentionally lightweight and Rails-aware rather than a full Ruby type analyzer. It finds practical field references such as method calls, symbols, instance variables, and quoted field names.

## Publish

Before publishing, replace these placeholder values in `package.json`:

- `publisher`
- `homepage`
- `repository.url`
- `bugs.url`

Then package or publish with `vsce`:

```sh
npm install
npm run package
npm run publish
```
