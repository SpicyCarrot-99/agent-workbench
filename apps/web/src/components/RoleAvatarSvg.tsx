import type { RoleAvatar } from '@workbench/shared';
import { Atom, Braces, ChartNoAxesColumn, ClipboardCheck, Compass, FilePenLine, Layers3, Network, ScanSearch, ShieldCheck, Telescope, Workflow } from 'lucide-react';

const symbols = {
  pm: Workflow, editor: Layers3, frontend: Braces, backend: Network, reviewer: ShieldCheck,
  idea: Atom, writer: FilePenLine, researcher: Telescope, checker: ClipboardCheck,
  architect: Compass, qa: ScanSearch, ops: ChartNoAxesColumn
};

export function RoleAvatarSvg({ avatar, themeColor, size = 40 }: { avatar: RoleAvatar; themeColor?: string; size?: number }) {
  const Icon = Object.hasOwn(symbols, avatar.value) ? symbols[avatar.value as keyof typeof symbols] : Workflow;
  return (
    <span aria-hidden="true" className="grid shrink-0 place-items-center rounded-xl border border-black/[0.06]"
      style={{ width: size, height: size, backgroundColor: avatar.bgColor || '#EFECE6', color: themeColor || '#2563EB' }}>
      <Icon width={Math.round(size * .52)} height={Math.round(size * .52)} />
    </span>
  );
}
