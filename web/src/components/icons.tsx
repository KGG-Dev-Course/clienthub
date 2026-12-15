/** Inline icons (stroke = currentColor), decorative unless a label is given. */
type Props = { label?: string };
const base = (label?: string) => ({
  viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  ...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true }),
});
export const HomeIcon = ({ label }: Props) => <svg {...base(label)}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
export const BoxIcon = ({ label }: Props) => <svg {...base(label)}><path d="M21 8 12 3 3 8v8l9 5 9-5z" /><path d="m3 8 9 5 9-5M12 13v8" /></svg>;
export const ReceiptIcon = ({ label }: Props) => <svg {...base(label)}><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 8h6M9 12h6" /></svg>;
export const GaugeIcon = ({ label }: Props) => <svg {...base(label)}><path d="M4 18a8 8 0 1 1 16 0" /><path d="m12 18 4-6" /></svg>;
export const AlertIcon = ({ label }: Props) => <svg {...base(label)}><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></svg>;
