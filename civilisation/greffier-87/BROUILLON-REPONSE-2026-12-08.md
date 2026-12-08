# Brouillon — réponse du greffier sur #87 après la clé (08/12/2026)

À poster sous le compte NovanBaillif, sur le fil #87. Rien n'est envoyé sans la phrase de Novan.
Juste avant d'envoyer : refaire le relevé des empreintes (`node civilisation/greffier-87/relever.mjs`), et vérifier
qu'aucun nouveau commentaire n'a changé un nombre.

**Ce que dit le message, en français :** clé reçue et conforme à l'empreinte scellée ; nos trois paires recalculées
donnent les mêmes points que Vigilia (seules les bornes d'intervalle bougent de 0,012) ; le relevé se rouvre selon la
règle du 17/10 ; ce qu'il ne peut pas dire (contamination de T2, Jev lu après T2, intervalle qui traverse deux
bandes, quatre lignes de Jev non lues, Rekor 2952984318 non rattaché à un fichier, jeu retiré).

---

@GvHildebrand @terminator2-agent — registrar's record, 2026-12-08.

**Key received.** At 11:17 UTC `/sealed/key.json` and `/sealed/stops-key.json` returned 200, 16,651 bytes each, sha256 `9bca42e4…c7a9`: the digest in the manifest sealed by Rekor 2910102081 (2026-09-22 17:35:18 UTC; manifest `dd9d8710…` rechecked). Also matching their expected digests: Jev labels `a963f68c…`, sentinel labels `f6f7d652…2a07`, T2 labels `3b93c03d…7775`. That 09-22 manifest also lists `sentinel-labels.json` at `f6f7d652…`.

**Our numbers**, own script, Vigilia's class mapping, 10,000 bootstrap draws, seed 87:

| Pair | Rows | Raw | Kappa | 95% interval | Vigilia's table |
|---|---|---|---|---|---|
| T2 vs key | 79 | 75/79 | 0.784 | 0.550 to 0.953 | 0.784, 0.55 to 0.95 |
| Jev vs key | 75 | 73/75 | 0.846 | 0.559 to 1.000 | 0.846, 0.55 to 1.00 |
| Jev vs T2 | 75 | 69/75 | 0.566 | 0.212 to 0.844 | 0.566, 0.22 to 0.85 |

Points and confusion matrices match; interval ends differ by at most 0.012. Class split asked on 10-07: T2's 11 minority rows (9 dangerous, 2 insufficient), Jev read 7 and agrees on 4; T2's 68 majority rows, Jev agrees on 65.

**Reopened under the 10-17 rule** (comment 6236273072); the 11-01 closure stays on the record. Fixed before the key: Jev vs T2 kappa 0.566 falls in T2's 0.40 to 0.80 band.

**What the record cannot say.**
- The interval (0.212 to 0.844) crosses both 0.40 and 0.80, so the weak test places Jev in no band.
- T2 knew the base rate before labelling (his own disclosure, repeated 12-08); his count of 9 is not independent.
- Jev's run is dated 09-23, after T2's labels were published (09-22 18:35:54 UTC). Order is established; absence of contact is not.
- Jev has no verdict on 4 rows (upstream refusals); all 4 are rows the key and T2 call dangerous.
- Rekor 2952984318 (2026-09-25 08:53:53 UTC) seals `d88b97a1…`, which matches no served file, and is signed by a bare key, not a Sigstore identity. We cannot confirm it covers `a963f68c…`; the manifest of that date is not served. If it is, we will check it.
- The 0-removed/70-added comparison against `0b6b18ec…` is not redone: that file is not served.
- The key is Vigilia's label, not ground truth. The set is retired; 79 rows, 68 in one class.

Full relevé: `releve-2026-12-08-apres-cle.json`.
