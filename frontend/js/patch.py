import sys

file_path = r"c:\Users\rajmo\Projects\ease_data\frontend\js\upload.js"
with open(file_path, "r", encoding="utf-8") as f:
    lines = f.readlines()

start_idx = -1
for i, line in enumerate(lines):
    if "const category = window.currentCategory" in line:
        start_idx = i
        break

end_idx = start_idx
while end_idx < len(lines) and not 'showBanner(`Upload failed: ${err.message}`, "error");' in lines[end_idx]:
    end_idx += 1
end_idx += 2  # Include "        });\n" AND "}\n" which is closing uploadFiles

replacement = """    const category = window.currentCategory || "General";

    showUploadProgress(category, files.length);

    const uploadPromises = Array.from(files).map(f => {
        const formData = new FormData();
        formData.append("category", category);
        formData.append("file", f);
        
        return fetch(`${backend}/upload`, {
            method: "POST",
            headers: authHeaders(),
            body: formData
        }).then(async res => {
            let data = {};
            try { data = await res.json(); } catch(e) {}
            if (!res.ok) {
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            if (data.error) throw new Error(data.error);
            return data;
        });
    });

    Promise.all(uploadPromises)
        .then(() => {
            showBanner(`✓ ${files.length} file${files.length > 1 ? "s" : ""} uploaded successfully`, "success");
            setTimeout(() => {
                if (typeof loadFilesTable === "function") loadFilesTable();
                if (typeof loadCategories === "function") loadCategories();
            }, 2000);
        })
        .catch(err => {
            console.error("[upload] Error:", err);

            if (err.message === "Failed to fetch") {
                showBanner("Checking upload status…", "info");
                setTimeout(() => {
                    if (typeof loadFilesTable === "function") loadFilesTable();
                    if (typeof loadCategories === "function") loadCategories();
                    hideUploadArea();
                }, 1500);
                return;
            }

            hideUploadArea();
            showBanner(`Upload failed: ${err.message}`, "error");
        });
}
"""

if start_idx != -1 and end_idx < len(lines) + 2:
    lines[start_idx:end_idx] = [replacement]
    with open(file_path, "w", encoding="utf-8") as f:
        f.writelines(lines)
    print("Successfully patched upload.js")
else:
    print(f"Failed to find block. start_idx={start_idx}, end_idx={end_idx}")
    sys.exit(1)
