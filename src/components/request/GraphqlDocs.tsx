"use client";

import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import type { SchemaHandle, SchemaMember } from "@/lib/graphqlSchema";

const MAX_MATCHES = 100;

/** Browse a fetched GraphQL schema: types, fields and arguments (#56). */
export default function GraphqlDocs({ schema }: { schema: SchemaHandle }) {
  // The types opened, the one shown last.
  const [trail, setTrail] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const open = (name: string) => {
    setTrail((t) => [...t, name]);
    setSearch("");
  };
  const name = trail.at(-1);
  const type = name ? schema.describe(name) : undefined;
  const query = search.trim().toLowerCase();
  const matches = query
    ? schema.types.filter((t) => t.toLowerCase().includes(query))
    : [];

  const typeLink = (label: string, target: string) => (
    <button
      type="button"
      onClick={() => open(target)}
      className="text-left text-brand-500 hover:underline"
    >
      {label}
    </button>
  );
  const field = (f: SchemaMember) => (
    <li key={f.name} className="border-b border-line-faint py-1.5">
      <div className="font-mono break-all">
        <span className="font-medium">{f.name}</span>
        {f.args.length > 0 && (
          <>
            (
            {f.args.map((a, i) => (
              <span key={a.name}>
                {i > 0 && ", "}
                {a.name}: {typeLink(a.type, a.typeName)}
              </span>
            ))}
            )
          </>
        )}
        : {typeLink(f.type, f.typeName)}
      </div>
      {f.description && <p className="text-muted">{f.description}</p>}
      {f.deprecated && (
        <p className="text-amber-600 dark:text-amber-400">
          Deprecated: {f.deprecated}
        </p>
      )}
    </li>
  );

  return (
    <section
      aria-label="Schema docs"
      className="flex h-full flex-col overflow-hidden text-xs"
    >
      <div className="flex items-center gap-1 border-b border-line-faint p-1.5">
        {name && (
          <button
            type="button"
            aria-label="Back"
            onClick={() => setTrail((t) => t.slice(0, -1))}
            className="rounded p-1 hover:bg-hover"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        )}
        <input
          aria-label="Search types"
          placeholder="Search types"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 rounded border border-line bg-transparent px-2 py-1"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 py-1">
        {query ? (
          <ul>
            {matches.slice(0, MAX_MATCHES).map((t) => (
              <li key={t} className="py-0.5 font-mono">
                {typeLink(t, t)}
              </li>
            ))}
            {!matches.length && <li className="text-muted">No such type.</li>}
          </ul>
        ) : type ? (
          <>
            <h3 className="font-mono font-semibold break-all">
              <span className="text-muted">{type.kind}</span> {type.name}
            </h3>
            {type.description && (
              <p className="text-muted">{type.description}</p>
            )}
            <ul>{type.fields.map(field)}</ul>
            <ul>
              {type.values.map((v) => (
                <li key={v} className="py-0.5 font-mono">
                  {type.kind === "enum" ? v : typeLink(v, v)}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ul>
            {schema.roots.map((r) => (
              <li key={r.operation} className="py-1 font-mono">
                {r.operation}: {typeLink(r.type, r.type)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
