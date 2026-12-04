def test_create_and_list_workspace(client, alice, workspace):
    assert workspace["role"] == "admin"
    assert workspace["member_count"] == 1
    r = client.get("/workspaces/", headers=alice["headers"])
    assert [w["id"] for w in r.json()] == [workspace["id"]]


def test_non_member_gets_404(client, bob, workspace):
    wid = workspace["id"]
    assert client.get(f"/workspaces/{wid}", headers=bob["headers"]).status_code == 404
    assert client.get(f"/workspaces/{wid}/documents", headers=bob["headers"]).status_code == 404
    assert client.get(f"/workspaces/{wid}/messages", headers=bob["headers"]).status_code == 404


def test_invite_join_and_roles(client, alice, bob, workspace):
    wid = workspace["id"]
    code = client.get(f"/workspaces/{wid}/invite", headers=alice["headers"]).json()["code"]
    assert len(code) == 9 and code[4] == "-"

    # Codes are case/dash-insensitive.
    r = client.post("/workspaces/join", json={"code": code.lower().replace("-", "")}, headers=bob["headers"])
    assert r.status_code == 200 and r.json() == {"workspace_id": wid, "already_member": False}
    r = client.post("/workspaces/join", json={"code": code}, headers=bob["headers"])
    assert r.json()["already_member"] is True

    # Members can't administer.
    assert client.patch(f"/workspaces/{wid}", json={"title": "x"}, headers=bob["headers"]).status_code == 403
    assert client.delete(f"/workspaces/{wid}", headers=bob["headers"]).status_code == 403
    assert client.get(f"/workspaces/{wid}/invite", headers=bob["headers"]).status_code == 403

    members = client.get(f"/workspaces/{wid}/members", headers=bob["headers"]).json()
    assert {m["username"]: m["role"] for m in members} == {"alice": "admin", "bob": "member"}

    # Rotating invalidates the old code.
    new_code = client.post(f"/workspaces/{wid}/invite/rotate", headers=alice["headers"]).json()["code"]
    assert new_code != code
    carol = client.post(
        "/auth/register", json={"username": "carol", "email": "c@example.com", "password": "Passw0rd!"}
    ).json()
    r = client.post(
        "/workspaces/join", json={"code": code}, headers={"Authorization": f"Bearer {carol['access_token']}"}
    )
    assert r.status_code == 404


def test_leave_and_remove(client, alice, bob, workspace):
    wid = workspace["id"]
    code = client.get(f"/workspaces/{wid}/invite", headers=alice["headers"]).json()["code"]
    client.post("/workspaces/join", json={"code": code}, headers=bob["headers"])

    # Last admin can't leave.
    assert client.delete(f"/workspaces/{wid}/members/{alice['id']}", headers=alice["headers"]).status_code == 400
    # Member can't remove others but can leave.
    assert client.delete(f"/workspaces/{wid}/members/{alice['id']}", headers=bob["headers"]).status_code == 403
    assert client.delete(f"/workspaces/{wid}/members/{bob['id']}", headers=bob["headers"]).status_code == 204
    assert client.get(f"/workspaces/{wid}", headers=bob["headers"]).status_code == 404


def test_rename_and_delete(client, alice, workspace):
    wid = workspace["id"]
    r = client.patch(f"/workspaces/{wid}", json={"title": "  Quantum  "}, headers=alice["headers"])
    assert r.status_code == 200 and r.json()["title"] == "Quantum"
    assert client.delete(f"/workspaces/{wid}", headers=alice["headers"]).status_code == 204
    assert client.get(f"/workspaces/{wid}", headers=alice["headers"]).status_code == 404
