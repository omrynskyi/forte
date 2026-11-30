from app.names import name_from_email


def test_name_from_email():
    assert name_from_email("isabel@larkspur.example") == "Isabel"
    assert name_from_email("ana.lindqvist@larkspur.example") == "Ana Lindqvist"
    assert name_from_email("jordan_reyes-2@x.example") == "Jordan Reyes"
    assert name_from_email("12345@x.example") == "12345@x.example"
