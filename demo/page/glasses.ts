/** The six glasses, in the order in which the server asks its questions. */
export const GLASSES = [
  { code: "429", name: "Too many tries" },
  { code: "400", name: "Makes no sense" },
  { code: "401", name: "Not signed in" },
  { code: "404", name: "Not yours" },
  { code: "409", name: "Already taken" },
  { code: "200", name: "Done" },
];

export function glassOf(status: number) {
  if (status < 400) return 5;
  if (status === 429) return 0;
  if (status === 401) return 2;
  if (status === 403 || status === 404) return 3;
  if (status === 409) return 4;
  return 1;
}
