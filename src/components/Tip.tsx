// Ayuda "?" (ver lib/tips.ts). Solo donde el texto de la pantalla no basta para entenderlo.
export default function Tip({ text }: { text: string }) {
  return (
    <button type="button" className="tip" data-tip={text} aria-label={text}>
      ?
    </button>
  );
}
