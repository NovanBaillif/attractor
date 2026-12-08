// Les appels de deploy.mjs vers Vercel, avec un délai limite et trois essais (relecture du 08/12/2026, point 4).
// Avant, un fetch sans délai pouvait rester pendu sur une ligne instable, et une erreur réseau arrêtait l'envoi au
// premier essai. Ici : chaque essai a son délai (AbortSignal.timeout) ; on réessaie après une erreur réseau, un délai
// dépassé ou une réponse que `reessayer` juge passagère, avec une attente croissante (3 s, puis 6 s).
// Aucun secret ici : les en-têtes viennent de l'appelant et ne sont jamais écrits dans un message d'erreur.
export const ESSAIS = 3;
export const passagere = r => r.status === 429 || r.status >= 500;

export async function appelVercel(url, options = {}, {
  essais = ESSAIS, delai = 60000, attente = i => i * 3000, reessayer = passagere,
  fetchImpl = fetch, pause = ms => new Promise(fin => setTimeout(fin, ms)),
} = {}) {
  for (let i = 1; ; i++) {
    let reponse;
    try {
      reponse = await fetchImpl(url, {...options, signal: AbortSignal.timeout(delai)});
    } catch (e) {
      if (i >= essais) {
        const cause = e?.name === 'TimeoutError' ? `délai de ${delai / 1000} s dépassé` : 'erreur réseau';
        throw Error(`${cause} après ${essais} essais (${new URL(url).pathname})`);
      }
      await pause(attente(i));
      continue;
    }
    if (reponse.ok || !reessayer(reponse) || i >= essais) return reponse;
    await pause(attente(i));
  }
}
