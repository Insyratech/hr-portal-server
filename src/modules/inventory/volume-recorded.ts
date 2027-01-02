/** Existing lots stay recorded when the column is absent or true. */
export function volumeIsRecorded(value: boolean | null | undefined): boolean {
  return value !== false;
}

export function bottleIsActive(
  status: string,
  remainingQty: number,
  volumeRecorded: boolean | null | undefined,
): boolean {
  return status === 'active' && (!volumeIsRecorded(volumeRecorded) || remainingQty > 0);
}

export function formatBottleVolume(
  remainingQty: number,
  receivedQty: number,
  unit: string,
  volumeRecorded: boolean | null | undefined,
): string {
  if (!volumeIsRecorded(volumeRecorded)) return 'Volume not recorded';
  return `${remainingQty} / ${receivedQty} ${unit}`.trim();
}
