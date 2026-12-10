/**
 * Куда приземлится перетаскиваемая строка.
 *
 * @param visualCenter Вертикальный центр строки в текущем положении (следует за пальцем).
 * @param centers Центры всех строк контейнера до начала перетаскивания, по порядку.
 * @param originIndex Исходный индекс перетаскиваемой строки.
 */
export function dropIndex(
  visualCenter: number,
  centers: readonly number[],
  originIndex: number,
): number {
  let index = 0;
  centers.forEach((center, position) => {
    if (position !== originIndex && center < visualCenter) index += 1;
  });
  return index;
}
