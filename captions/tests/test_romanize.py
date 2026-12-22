import pytest

from scripts.romanize import devanagari_to_latin

# Same cases as web/src/lib/transliterate.test.js -- the two must agree.
CASES = [
    ("आप", "aap"),
    ("क्या", "kya"),
    ("आप हैं", "aap hain"),
    ("नमस्ते", "namaste"),
    ("स्कूल", "skool"),
    ("ज़रूर", "zaroor"),
    ("लड़का", "ladaka"),
    ("हूँ", "hoon"),
    ("हिंदी", "hindee"),
    ("दुःख", "duhkh"),
    ("२०२४", "2024"),
    ("मुझे office जाना है", "mujhe office jaana hai"),
    ("ॐ", "om"),
    ("टमाटर", "tamaatar"),
    ("तमातर", "tamaatar"),
]


@pytest.mark.parametrize("text,expected", CASES)
def test_matches_the_web_transliterator(text, expected):
    assert devanagari_to_latin(text) == expected


def test_empty_and_none_pass_through():
    assert devanagari_to_latin("") == ""
    assert devanagari_to_latin(None) is None
