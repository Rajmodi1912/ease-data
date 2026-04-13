import pytest
from io import BytesIO
from unittest.mock import patch

@patch("routes.upload._get_current_user")
def test_upload_mismatched_key(mock_get_user, client):
    """Reproduction: Sending 'files' key when 'file' is expected causes 400."""
    mock_get_user.return_value = {"id": 1, "username": "testuser"}
    
    headers = {"Authorization": "Bearer test_token"}
    data = {
        "files": (BytesIO(b"dummy data"), "test.csv"),
        "category": "Test"
    }
    
    response = client.post("/upload", data=data, headers=headers, content_type='multipart/form-data')
    assert response.status_code == 400
    assert b"No file provided" in response.data

@patch("routes.upload._get_current_user")
@patch("routes.upload.get_db_connection")
def test_upload_correct_key(mock_get_db, mock_get_user, client):
    """Reproduction: Sending 'file' key works (doesn't return 400 'No file provided')."""
    mock_get_user.return_value = {"id": 1, "username": "testuser"}
    
    # Mocking the entire DB sequence to avoid actual DB calls
    mock_conn = mock_get_db.return_value
    mock_cur = mock_conn.cursor.return_value
    mock_cur.fetchone.return_value = None # For 'SELECT id FROM uploaded_files ...'
    
    headers = {"Authorization": "Bearer test_token"}
    data = {
        "file": (BytesIO(b"col1,col2\nval1,val2"), "test.csv"),
        "category": "Test"
    }
    
    response = client.post("/upload", data=data, headers=headers, content_type='multipart/form-data')
    
    # It might still fail later (e.g. 500 if more mocks needed), but it shouldn't be 400 "No file provided"
    assert not (response.status_code == 400 and b"No file provided" in response.data)
