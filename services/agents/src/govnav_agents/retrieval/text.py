"""Script-aware text normalisation and tokenisation for Sinhala, Tamil and Latin text.

Sinhala and Tamil are agglutinative: "සහතිකය", "සහතිකයක්" and "සහතිකයට" all mean
"certificate". Whole-word matching misses these, so every word also contributes
character n-grams. Zero-width joiners (used in Sinhala conjuncts such as "ශ්‍ය")
are removed so that typed and copy-pasted variants match.
"""

from __future__ import annotations

import math
import re
import unicodedata
from difflib import SequenceMatcher

_ZW = re.compile(r"[​‌‍﻿]")
_TOKEN = re.compile(r"[\w඀-෿஀-௿]+", re.UNICODE)

# Light normalisation of common romanised spelling variants (Singlish/Tanglish).
_ROMAN_VARIANTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"th"), "t"),
    (re.compile(r"dh"), "d"),
    (re.compile(r"aa+"), "a"),
    (re.compile(r"ee+"), "i"),
    (re.compile(r"oo+"), "u"),
    (re.compile(r"w"), "v"),
)

_STOP_EN = frozenset(
    "a an the i my me to for of in on and or is it do does need want get how what where can".split()
)


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = _ZW.sub("", text)
    return text.lower().strip()


def _roman_fold(word: str) -> str:
    for pattern, repl in _ROMAN_VARIANTS:
        word = pattern.sub(repl, word)
    return word


def words(text: str) -> list[str]:
    return _TOKEN.findall(normalize(text))


def tokens(text: str, *, ngram: tuple[int, int] = (3, 4)) -> list[str]:
    """Tokens for lexical retrieval: words + character n-grams per word."""
    out: list[str] = []
    for w in words(text):
        is_latin = w.isascii()
        if is_latin and w in _STOP_EN:
            continue
        base = _roman_fold(w) if is_latin else w
        out.append(f"w:{base}")
        padded = f"^{base}$"
        lo, hi = ngram
        for n in range(lo, hi + 1):
            if len(padded) < n:
                continue
            out.extend(f"g:{padded[i : i + n]}" for i in range(len(padded) - n + 1))
    return out


# Words that ask ABOUT a procedure already in view (fee, time, documents, office, form).
# They are "known" for novelty purposes in every input variety, so "gasthuwa keeyada?"
# counts as a follow-up while "renew my passport" does not.
FOLLOW_UP_WORDS = frozenset(
    """
    fee fees cost costs price charge charges pay much long time days day take takes documents document
    papers bring need needed where office offices open hours timing form forms apply application online
    gasthuwa gaasthuwa gasthuva keeyada kiyada kiyadha keeyak kochchara kalaya kaalaya dawas dawasak
    lekhana lekana liyakiyawili kohenda kohed kohe kantoruwa pooraya poramaya
    kattanam kattanamaa evvalavu evlo evalo naal naatkal neram aavanam aavanangal avanangal enge engae
    aluvalagam padivam
    ගාස්තුව ගාස්තු කීයද කීයක් කාලය දින ලේඛන ලියකියවිලි කොහෙද කාර්යාලය පෝරමය
    கட்டணம் எவ்வளவு காலம் நாள் ஆவணங்கள் ஆவணம் எங்கே அலுவலகம் படிவம்
    how much long take does it that this one ona one onna venum vendum thevai enna ethana eppadi
    kohomada monawada mokakda kochchara kal yanawada tiyenawada thiyenawada ganna eka ekata
    adhu adhukku athukku aagum agum
    කොච්චර කල් යනවද යන්නේ තියෙනවද ඕනේ ඕනෙ ඕන මොනවද මොනවාද කොහොමද ගන්න ඒක ඒකට ඒකේ
    என்ன வேண்டும் தேவை எத்தனை எப்படி ஆகும் அது அதற்கு அதுக்கு
    """.split()
)


def fold_word(word: str) -> str:
    """A word in the form the indexes compare: romanised spellings folded, scripts kept."""
    return _roman_fold(word) if word.isascii() else word


_FOLLOW_UP_FOLDED = frozenset(fold_word(w) for w in FOLLOW_UP_WORDS)
_FOLLOW_UP_STEMS = tuple(w for w in _FOLLOW_UP_FOLDED if not w.isascii() and len(w) >= 3)


def words_match(a: str, b: str) -> bool:
    """Whether two folded words are the same word, allowing for suffixes and typos.

    Sinhala and Tamil add case endings ("සහතිකයට" for "සහතිකය"), so script words match on a
    long shared prefix. Latin words of five letters or more allow a typo or two ("incme").
    """
    if a == b:
        return True
    if a.isascii() != b.isascii():
        return False
    shortest = min(len(a), len(b))
    if not a.isascii():
        shared = next((i for i, (x, y) in enumerate(zip(a, b, strict=False)) if x != y), shortest)
        return shortest >= 3 and shared >= max(3, math.ceil(0.7 * shortest))
    if shortest < 5 or abs(len(a) - len(b)) > 2 or a[0] != b[0]:
        return False
    return SequenceMatcher(None, a, b).ratio() >= 0.8


def is_follow_up_word(word: str) -> bool:
    """A folded word that asks ABOUT a procedure (fee, time, documents) rather than naming one."""
    if word in _FOLLOW_UP_FOLDED:
        return True
    return not word.isascii() and any(words_match(word, stem) for stem in _FOLLOW_UP_STEMS)


# English function words. Only for picking content words: they never name a service, so
# "which office do I go to?" is a follow-up, not a question about an unknown service.
_FUNCTION_EN = _STOP_EN | frozenset(
    """
    am are was were be been being has have had will would shall should could may might must
    this that these those there here which who whom whose when why with from by at as into onto
    about after before over under up down out off again then than so if but not no yes also too
    very just only please pls ok okay you your yours we our us they their them he him his she her
    its it's i'm i've im ive ill dont don't cant can't any some all each every other another
    same such own go goes going went come comes coming got getting give gives tell say said
    know let make want wants wanted would like still now today soon there's what's how's
    """.split()
)


def content_words(text: str) -> list[str]:
    """Folded words that could name a procedure: no function words, follow-up words or numbers."""
    out: list[str] = []
    for w in words(text):
        if (w.isascii() and w in _FUNCTION_EN) or w.isdigit():
            continue
        folded = fold_word(w)
        if not is_follow_up_word(folded) and folded not in out:
            out.append(folded)
    return out


def follow_up_tokens() -> frozenset[str]:
    """FOLLOW_UP_WORDS in the same normalised word-token form as :func:`tokens`."""
    return frozenset(t for w in FOLLOW_UP_WORDS for t in tokens(w) if t.startswith("w:"))
