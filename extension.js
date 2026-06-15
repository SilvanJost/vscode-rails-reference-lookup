"use strict";

const vscode = require("vscode");

const RUBY_WORD = /[A-Za-z_][A-Za-z0-9_!?=]*/g;
const SCHEMA_TABLE = /^\s*create_table\s+["']([^"']+)["']/;
const SCHEMA_COLUMN = /^\s*t\.(?!index\b)([a-z_]+)\s+["']([^"']+)["']/;
const MODEL_CLASS = /^\s*class\s+([A-Z][A-Za-z0-9_:]*)\s*<\s*(?:ApplicationRecord|ActiveRecord::Base)\b/m;
const SELF_TABLE_NAME = /^\s*self\.table_name\s*=\s*["']([^"']+)["']/m;

let schemaCache;
let outputChannel;

function activate(context) {
  const command = vscode.commands.registerCommand("railsFieldReferences.findReferences", findReferencesCommand);
  const diagnoseCommand = vscode.commands.registerCommand("railsFieldReferences.diagnoseAtCursor", diagnoseAtCursorCommand);
  const referenceProvider = vscode.languages.registerReferenceProvider(
    [{ language: "ruby" }, { language: "erb" }, { language: "haml" }, { language: "slim" }],
    { provideReferences }
  );
  outputChannel = vscode.window.createOutputChannel("Rails Reference Lookup");

  const schemaWatcher = vscode.workspace.createFileSystemWatcher("**/db/schema.rb");
  schemaWatcher.onDidChange(clearSchemaCache);
  schemaWatcher.onDidCreate(clearSchemaCache);
  schemaWatcher.onDidDelete(clearSchemaCache);

  context.subscriptions.push(command, diagnoseCommand, referenceProvider, schemaWatcher, outputChannel);
}

function deactivate() {}

async function findReferencesCommand() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }

  const schema = await getSchema();
  const word = getWordAt(editor.document, editor.selection.active);

  if (word && schema.columns.has(word)) {
    await showLocations(editor, word, await findFieldReferences(word));
    return;
  }

  if (word && shouldFindRubyMethodReferences()) {
    await showLocations(editor, word, await findRubySymbolReferences(word));
    return;
  }

  if (!schema.tables.size) {
    vscode.window.showWarningMessage("No Rails schema found at db/schema.rb.");
    return;
  }

  const field = await resolveField(editor.document, editor.selection.active, schema);
  if (!field) {
    return;
  }

  await showLocations(editor, field.name, await findFieldReferences(field.name));
}

async function diagnoseAtCursorCommand() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }

  const schema = await getSchema();
  const word = getWordAt(editor.document, editor.selection.active);
  const tableName = await inferTableForDocument(editor.document);
  const fieldMatches = word && schema.columns.has(word) ? await findFieldReferences(word) : [];
  const methodMatches = word && shouldFindRubyMethodReferences() ? await findRubySymbolReferences(word) : [];

  outputChannel.clear();
  outputChannel.appendLine("Rails Reference Lookup Diagnostics");
  outputChannel.appendLine("");
  outputChannel.appendLine(`File: ${editor.document.uri.fsPath}`);
  outputChannel.appendLine(`Language: ${editor.document.languageId}`);
  outputChannel.appendLine(`Cursor word: ${word || "(none)"}`);
  outputChannel.appendLine(`Schema loaded: ${schema.tables.size > 0 ? "yes" : "no"}`);
  outputChannel.appendLine(`Schema tables: ${schema.tables.size}`);
  outputChannel.appendLine(`Schema fields: ${schema.columns.size}`);
  outputChannel.appendLine(`Inferred table for current file: ${tableName || "(none)"}`);
  outputChannel.appendLine(`Word is schema field: ${word && schema.columns.has(word) ? "yes" : "no"}`);
  outputChannel.appendLine(`Field references found: ${fieldMatches.length}`);
  outputChannel.appendLine(`Ruby method fallback enabled: ${shouldFindRubyMethodReferences() ? "yes" : "no"}`);
  outputChannel.appendLine(`Ruby method-like references found: ${methodMatches.length}`);
  outputChannel.appendLine("");
  outputChannel.appendLine("If Shift+F12 opens this extension, railsFieldReferences.overrideShiftF12 is enabled.");
  outputChannel.show(true);
}

async function showLocations(editor, label, locations) {
  if (!locations.length) {
    vscode.window.showInformationMessage(`No references found for ${label}.`);
    return;
  }

  await vscode.commands.executeCommand(
    "editor.action.showReferences",
    editor.document.uri,
    editor.selection.active,
    locations
  );
}

async function provideReferences(document, position) {
  const word = getWordAt(document, position);
  if (!word) {
    return [];
  }

  const schema = await getSchema();
  if (schema.columns.has(word)) {
    return findFieldReferences(word);
  }

  if (!shouldFindRubyMethodReferences()) {
    return [];
  }

  return findRubySymbolReferences(word);
}

async function resolveField(document, position, schema) {
  const word = getWordAt(document, position);
  if (word && schema.columns.has(word)) {
    return { name: word };
  }

  const tableName = await inferTableForDocument(document);
  if (tableName && schema.tables.has(tableName)) {
    const fields = Array.from(schema.tables.get(tableName)).sort();
    const selected = await vscode.window.showQuickPick(fields, {
      title: `Find references in ${tableName}`,
      placeHolder: "Choose an Active Record field"
    });

    return selected ? { name: selected } : undefined;
  }

  const selected = await vscode.window.showQuickPick(Array.from(schema.columns).sort(), {
    title: "Find Active Record field references",
    placeHolder: "Choose a field from db/schema.rb"
  });

  return selected ? { name: selected } : undefined;
}

async function getSchema() {
  if (schemaCache) {
    return schemaCache;
  }

  const schemaFiles = await vscode.workspace.findFiles("**/db/schema.rb", "**/{node_modules,tmp,log,vendor,bundle,.git}/**", 1);
  const tables = new Map();
  const columns = new Set();

  if (!schemaFiles.length) {
    schemaCache = { tables, columns };
    return schemaCache;
  }

  const content = Buffer.from(await vscode.workspace.fs.readFile(schemaFiles[0])).toString("utf8");
  let currentTable;

  for (const line of content.split(/\r?\n/)) {
    const tableMatch = line.match(SCHEMA_TABLE);
    if (tableMatch) {
      currentTable = tableMatch[1];
      tables.set(currentTable, new Set(["id", "created_at", "updated_at"]));
      columns.add("id");
      columns.add("created_at");
      columns.add("updated_at");
      continue;
    }

    if (currentTable && /^\s*end\s*$/.test(line)) {
      currentTable = undefined;
      continue;
    }

    if (!currentTable) {
      continue;
    }

    const columnMatch = line.match(SCHEMA_COLUMN);
    if (columnMatch) {
      tables.get(currentTable).add(columnMatch[2]);
      columns.add(columnMatch[2]);
    }
  }

  schemaCache = { tables, columns };
  return schemaCache;
}

function clearSchemaCache() {
  schemaCache = undefined;
}

async function inferTableForDocument(document) {
  const uriPath = document.uri.path;
  const text = document.getText();
  const explicitTable = text.match(SELF_TABLE_NAME);
  if (explicitTable) {
    return explicitTable[1];
  }

  const modelClass = text.match(MODEL_CLASS);
  if (modelClass) {
    return pluralize(underscore(modelClass[1].split("::").pop()));
  }

  const modelPath = uriPath.match(/\/app\/models\/(.+)\.rb$/);
  if (modelPath) {
    return pluralize(modelPath[1].split("/").pop());
  }

  return undefined;
}

async function findFieldReferences(fieldName) {
  const locations = [];
  for (const { uri, text, document } of await readSearchDocuments()) {
    locations.push(...findFieldReferencesInDocument(document, text, fieldName));
  }

  return sortLocations(locations);
}

async function findRubySymbolReferences(symbolName) {
  const locations = [];
  for (const { uri, text, document } of await readSearchDocuments()) {
    locations.push(...findRubySymbolReferencesInDocument(document, text, symbolName));
  }

  return sortLocations(locations);
}

async function readSearchDocuments() {
  const config = vscode.workspace.getConfiguration("railsFieldReferences");
  const includeGlobs = config.get("includeGlobs");
  const excludeGlob = config.get("excludeGlob");
  const files = new Map();

  for (const includeGlob of includeGlobs) {
    const matches = await vscode.workspace.findFiles(includeGlob, excludeGlob);
    for (const uri of matches) {
      files.set(uri.toString(), uri);
    }
  }

  const documents = [];
  for (const uri of files.values()) {
    const bytes = await vscode.workspace.fs.readFile(uri);
    const text = Buffer.from(bytes).toString("utf8");
    const document = await vscode.workspace.openTextDocument(uri);
    documents.push({ uri, text, document });
  }

  return documents;
}

function findFieldReferencesInDocument(document, text, fieldName) {
  const locations = [];
  const escaped = escapeRegExp(fieldName);
  const patterns = [
    new RegExp(`\\b${escaped}\\b`, "g"),
    new RegExp(`[:@]${escaped}\\b`, "g"),
    new RegExp(`["']${escaped}["']`, "g")
  ];
  const seen = new Set();

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const startOffset = match.index + match[0].indexOf(fieldName);
      const key = `${document.uri.toString()}:${startOffset}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      const start = document.positionAt(startOffset);
      const end = document.positionAt(startOffset + fieldName.length);
      locations.push(new vscode.Location(document.uri, new vscode.Range(start, end)));
    }
  }

  return sortLocations(locations);
}

function findRubySymbolReferencesInDocument(document, text, symbolName) {
  const locations = [];
  const escaped = escapeRegExp(symbolName);
  const methodSuffix = "[!?=]?";
  const patterns = [
    new RegExp(`\\bdef\\s+(?:self\\.)?(${escaped}${methodSuffix})\\b`, "g"),
    new RegExp(`\\.\\s*(${escaped}${methodSuffix})\\b`, "g"),
    new RegExp(`\\b(${escaped}${methodSuffix})\\s*(?=[({])`, "g"),
    new RegExp(`\\bsend\\s*\\(?\\s*:((${escaped})${methodSuffix})\\b`, "g"),
    new RegExp(`["'](${escaped}${methodSuffix})["']`, "g"),
    new RegExp(`:(${escaped}${methodSuffix})\\b`, "g")
  ];

  if (document.languageId === "ruby") {
    patterns.push(new RegExp(`\\b(${escaped}${methodSuffix})\\b`, "g"));
  }

  const seen = new Set();

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const matchedSymbol = match[1] || match[2] || symbolName;
      const startOffset = match.index + match[0].indexOf(matchedSymbol);
      const key = `${document.uri.toString()}:${startOffset}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      const start = document.positionAt(startOffset);
      const end = document.positionAt(startOffset + matchedSymbol.length);
      locations.push(new vscode.Location(document.uri, new vscode.Range(start, end)));
    }
  }

  return sortLocations(locations);
}

function sortLocations(locations) {
  return locations.sort((a, b) => {
    const fileOrder = a.uri.toString().localeCompare(b.uri.toString());
    return fileOrder || a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character;
  });
}

function shouldFindRubyMethodReferences() {
  return vscode.workspace.getConfiguration("railsFieldReferences").get("enableRubyMethodReferences");
}

function getWordAt(document, position) {
  const range = document.getWordRangeAtPosition(position, RUBY_WORD);
  if (!range) {
    return undefined;
  }

  return document.getText(range).replace(/[!?=]$/, "");
}

function underscore(value) {
  return value
    .replace(/::/g, "/")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

function pluralize(value) {
  if (value.endsWith("y") && !/[aeiou]y$/.test(value)) {
    return `${value.slice(0, -1)}ies`;
  }

  if (/(s|x|z|ch|sh)$/.test(value)) {
    return `${value}es`;
  }

  return `${value}s`;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  activate,
  deactivate,
  _test: {
    findFieldReferencesInDocument,
    findRubySymbolReferencesInDocument,
    underscore,
    pluralize
  }
};
