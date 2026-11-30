import type { FormationSnapshot, Lane } from './types';

export interface FormationPreset {
  id: string;
  label: string;
  description: string;
  frontline: number;
  backline: number;
  formation: FormationSnapshot;
}

function makePreset(id: string, label: string, description: string, frontline: number, backline: number): FormationPreset {
  const slots = Array.from({ length: frontline }, (_, index) => ({ id: `front-${index + 1}`, lane: 'frontline' as Lane, row: 0, column: index }));
  slots.push(...Array.from({ length: backline }, (_, index) => ({ id: `back-${index + 1}`, lane: 'backline' as Lane, row: 1, column: index })));
  return { id, label, description, frontline, backline, formation: { presetName: label, slots } };
}

export const FORMATION_PRESETS: FormationPreset[] = [
  makePreset('balanced', 'Cân bằng · 1-4', 'Một tuyến trước bảo vệ bốn ô công.', 1, 4),
  makePreset('hybrid', 'Linh hoạt · 2-3', 'Hai ô thủ giữ nhịp, ba ô công tạo áp lực.', 2, 3),
  makePreset('defensive', 'Phòng thủ · 3-2', 'Ba ô thủ kiểm soát mục tiêu, hai ô công kết liễu.', 3, 2),
  makePreset('fortress', 'Pháo đài · 4-1', 'Bốn ô thủ đổi tempo lấy khả năng sống sót.', 4, 1),
];

export function formationPresetFor(formation?: FormationSnapshot): FormationPreset {
  const current = formation?.slots.filter(slot => slot.lane === 'frontline').length;
  return FORMATION_PRESETS.find(preset => preset.frontline === current) ?? FORMATION_PRESETS[0]!;
}
