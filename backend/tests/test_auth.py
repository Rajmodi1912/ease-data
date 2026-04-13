import pytest
from unittest.mock import MagicMock, patch

def test_login_invalid_credentials(client):
    """Test login with wrong password."""
    # Mock DB response: no user found
    with patch("app.get_db_connection") as mock_conn:
        mock_cur = mock_conn.return_value.cursor.return_value
        mock_cur.fetchone.return_value = None
        
        response = client.post("/login", json={
            "username": "nonexistent",
            "password": "wrongpassword"
        })
        assert response.status_code == 401
        assert b"Invalid username or password" in response.data

def test_registration_success(client):
    """Test successful user registration."""
    with patch("app.get_db_connection") as mock_conn:
        response = client.post("/register", json={
            "username": "newuser",
            "password": "securepassword123",
            "email": "test@example.com"
        })
        assert response.status_code == 200
        assert b"Account created" in response.data

def test_admin_create_user_requires_admin(client):
    """Test that creating a user requires admin privileges."""
    response = client.post("/admin/create-user", json={
        "username": "testuser",
        "password": "password",
        "role": "user"
    })
    # Should fail because no Authorization header is provided
    assert response.status_code == 401
    assert b"Not logged in" in response.data

def test_admin_stats_restricted(client):
    """Test that admin stats endpoint is restricted."""
    response = client.get("/admin/stats")
    assert response.status_code == 401
