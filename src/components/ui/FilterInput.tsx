import { Search, X } from "lucide-react";

/** A search box that filters a sidebar list. Escape clears it. */
export default function FilterInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5">
      <Search className="h-3.5 w-3.5 shrink-0 text-subtle" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
        aria-label={label}
        placeholder={label}
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-xs outline-none"
      />
      {value && (
        <button
          onClick={() => onChange("")}
          aria-label="Clear filter"
          className="shrink-0 rounded p-0.5 text-subtle hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
