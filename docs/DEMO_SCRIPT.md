# GovNavAI demo video: script and shot list

**Length:** 2 min 45 s (target 2:30 to 3:00). **Format:** 1080p screen recording of a phone-sized browser (375 px, or an Android phone mirrored), plus two short live-action shots. **Voice-over:** English, with Sinhala and Tamil on screen. **Story:** Kumari's journey, from three failed trips to a first-visit success.

## Before recording

- [ ] Deploy with the Gemini key set (`docs/DEPLOY.md`), so voice, photo extraction and wording are live. Check `/healthz` says `"mode": "gemini"`.
- [ ] Reset the demo phone with the "Delete my data" button on the Profile page. Language: Sinhala. Text size: A+.
- [ ] Use a **sample NIC card image** made for the demo (a made-up name and a valid-format made-up number), never a real person's card.
- [ ] Sign in to the officer console on a laptop with the Counter view open.
- [ ] Run `pnpm evals --mode gemini` and put the headline numbers into scene 11.

## Shot list

| # | Time | Visual | Voice-over / on-screen text |
|---|---|---|---|
| 1 | 0:00–0:15 | Live action: a shop counter in Kuruwita, then a bus. Three quick title cards: "Trip 1: a missing document", "Trip 2: the wrong form", "Trip 3: the wrong office". | "This is Kumari. She runs a small shop in Kuruwita. Her daughter needs an income certificate for her Mahapola scholarship. Kumari has been to the Divisional Secretariat three times. Three lost working days, and still no certificate." |
| 2 | 0:15–0:25 | Phone: GovNavAI Home in Sinhala, with the dark hero "What do you need from the government?" and the **සිං \| த \| En** toggle. | "She is not alone. Millions of Sri Lankans lose days like this every year. So we built GovNavAI." |
| 3 | 0:25–0:40 | Tap the mic and speak in Sinhala: *"මගේ දුවට ශිෂ්‍යත්වයට ආදායම් සහතිකයක් ඕනේ"*. The words appear in the ask bar; Kumari checks them and sends. | "Kumari just asks, in Sinhala, out loud. Gemini Live turns her voice into text. She checks it before anything is sent." |
| 4 | 0:40–0:58 | The answer card: office, fee and time, then zoom in on the **source chip** ("Verified · Kuruwita DS · date"). Tap the speaker icon to read it aloud. | "The answer is in plain Sinhala: which office, the fee and how long it takes. But look at this line. Every fact comes from a verified government record with its source. Gemini writes the words; it never makes up the fee." |
| 5 | 0:58–1:10 | Open the checklist and tick two items. Show the "AI can pre-fill" badge on the application form. Go back Home: "Continue: Income certificate 2 of 4". | "Her exact checklist. Nothing she hasn't been told about. It's saved on her phone, even offline." |
| 6 | 1:10–1:25 | Profile: photo of the sample NIC, then the fields fill in (name, NIC, date of birth, gender). Kumari confirms each one. Caption: "Photo discarded after reading". | "She takes a photo of her ID card. Gemini reads it, our validators check the NIC number, and the photo is thrown away. She confirms every value." |
| 7 | 1:25–1:45 | The form preview: the real official income certificate form with values in Sinhala, a "% filled" badge, colour-coded fields, and the callout "Sign field 06 in front of the Grama Niladhari". Tap Download, and the PDF opens. | "Now the part nobody else does. GovNavAI found the official form and filled it in, in correctly shaped Sinhala, on the real government layout. It even shows what she must still do by hand." |
| 8 | 1:45–1:55 | Visit pack: office, hours, checklist and QR. "Add to home screen". | "Everything for the counter fits on one page: her Visit pack." |
| 9 | 1:55–2:10 | Live action or laptop: the officer's **Counter view** scans the QR and shows the procedure, ticked checklist and form summary. The officer marks the visit successful. | "At the counter, the officer scans it and sees she came prepared. Officers also publish forms, approve every procedure record, and see what citizens asked that we couldn't answer." |
| 10 | 2:10–2:25 | Switch the toggle to **த**; the whole UI changes to Tamil. Type a Tanglish question and the answer comes back in Tamil. Then type "How do I renew my passport?" and get the honest decline with the 1919 hotline. | "Tamil has full parity, and so do Singlish and Tanglish. When a question is outside what we've verified, GovNavAI says so honestly and points to the right help, instead of guessing." |
| 11 | 2:25–2:40 | Evaluation numbers on screen: answer accuracy, wrong answers, decline recall, the per-language table, groundedness 100%. | "We test it on 90 real-style questions across five input varieties, reported separately for each language. *[Read the Gemini-mode numbers.]*" |
| 12 | 2:40–2:45 | Kumari at the DS counter, receiving her certificate. End card: logo, repo link, live link. | **"Judge us on one number: first-visit success rate."** |

## Notes for the edit

- Keep the cursor slow and the text size at A+ so the Sinhala and Tamil are readable on a small screen.
- Caption every Sinhala and Tamil line in English.
- Put only Gemini-mode numbers on screen, with the date they were measured. Don't show offline numbers as if they were Gemini numbers.
- Blur any real phone numbers or addresses in the office records if they appear by accident (the demo data is public office data).
