MINI_PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def _upload(client, headers, wid, content=MINI_PDF, name="notes.pdf"):
    return client.post(
        f"/workspaces/{wid}/documents", files={"file": (name, content, "application/pdf")}, headers=headers
    )


def test_upload_validation(client, alice, workspace):
    wid = workspace["id"]
    assert _upload(client, alice["headers"], wid, name="notes.txt").status_code == 400
    assert _upload(client, alice["headers"], wid, content=b"not a pdf at all").status_code == 400
    too_big = b"%PDF-" + b"0" * (1024 * 1024 + 10)
    assert _upload(client, alice["headers"], wid, content=too_big).status_code == 413


def test_upload_list_duplicate_delete(client, alice, bob, workspace):
    wid = workspace["id"]
    r = _upload(client, alice["headers"], wid, name="../../etc/Lecture 1.PDF")
    assert r.status_code == 202, r.text
    doc = r.json()
    assert doc["filename"] == "Lecture 1.pdf"
    assert doc["status"] == "PENDING"
    assert doc["size_bytes"] == len(MINI_PDF)

    assert _upload(client, alice["headers"], wid).status_code == 409  # same bytes

    docs = client.get(f"/workspaces/{wid}/documents", headers=alice["headers"]).json()
    assert [d["id"] for d in docs] == [doc["id"]]

    # Outsiders can't touch it.
    assert client.delete(f"/workspaces/{wid}/documents/{doc['id']}", headers=bob["headers"]).status_code == 404
    assert client.post(f"/workspaces/{wid}/documents/{doc['id']}/retry", headers=alice["headers"]).status_code == 409

    assert client.delete(f"/workspaces/{wid}/documents/{doc['id']}", headers=alice["headers"]).status_code == 204
    assert client.get(f"/workspaces/{wid}/documents", headers=alice["headers"]).json() == []
