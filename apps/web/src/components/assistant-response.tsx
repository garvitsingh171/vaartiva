// Render only a small text-formatting subset. Sources remain separate, authorized controls.
function inline(line: string) {
  return line
    .split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)
    .map((part, i) =>
      i % 2 === 0 ? (
        part
      ) : part.startsWith('**') ? (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ) : (
        <code key={i}>{part.slice(1, -1)}</code>
      ),
    );
}
export function AssistantResponse({ text }: { text?: string | null }) {
  if (!text) return null;
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="answer">
      {blocks.map((block, index) => {
        const lines = block.split('\n');
        if (lines.every((line) => /^[-*] /.test(line)))
          return (
            <ul key={index}>
              {lines.map((line, i) => (
                <li key={i}>{inline(line.slice(2))}</li>
              ))}
            </ul>
          );
        return <p key={index}>{inline(block)}</p>;
      })}
    </div>
  );
}
