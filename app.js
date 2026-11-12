const { jsPDF } = window.jspdf;

// STATE KOSONG: Diatur otomatis ke 1 vendor untuk mode awal
const state = {
  procurementType: "repeat",
  participantMode: "name",
  participantsText: [{ name: "", notes: "(REPEAT ORDER)" }],
  participantsImage: [{ name: "", image: null, notes: "" }],
  historyPOs: {},
  padiData: {},
  managerSignature: null,
  buyerSignature: null,
  vendors: [""],
  activeVendorIds: [],
  items: [
    {
      noPr: "", item: "", material: "", description: "", qty: "", uom: "", plant: "",
      valuationPrice: "",
      hasLastPO: false, lastPONote: "", lastPOSatuan: "", lastPOTanggal: "", lastPOVendor: "",
      prices: [""]
    }
  ],
  tax: 11,
  manager: "",
  buyer: "",
  fileName: ""
};

let activeUploadBoxId = null; 

function blankItem() {
  return {
    noPr: "", item: "", material: "", description: "", qty: "", uom: "", plant: "",
    valuationPrice: "",
    hasLastPO: false, lastPONote: "", lastPOSatuan: "", lastPOTanggal: "", lastPOVendor: "",
    prices: state.vendors.map(() => "")
  };
}

const $ = id => document.getElementById(id);
const num = s => Number(String(s ?? "").replace(/[^\d.-]/g, "")) || 0;
const idr = n => Math.round(n || 0).toLocaleString("id-ID");
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m])) }
function validUrl(s) { try { const u = new URL(s); return ["http:", "https:"].includes(u.protocol) } catch (e) { return false } }

// ================= FITUR LOCAL STORAGE & JSON =================
function saveToLocal() {
  try {
    localStorage.setItem("padiProcurementState", JSON.stringify(state));
  } catch (e) {
    console.warn("Local storage penuh (mungkin ukuran gambar terlalu besar), data tidak dapat tersimpan otomatis.", e);
  }
}

function loadFromLocal() {
  const saved = localStorage.getItem("padiProcurementState");
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      Object.assign(state, parsed);
      return true;
    } catch (e) {
      console.error("Gagal membaca Local Storage", e);
    }
  }
  return false;
}

function exportJSON() {
  const dataStr = JSON.stringify(state);
  const blob = new Blob([dataStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;

  const firstPr = (state.items.length > 0 && state.items[0].noPr) ? state.items[0].noPr : "dokumen";
  a.download = `Backup_PADI_${firstPr}.json`;

  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      Object.assign(state, parsed);
      fullRender();
      alert("✅ Data berhasil diimpor!");
    } catch (err) {
      alert("❌ Gagal mengimpor file: Format JSON tidak valid.");
    }
  };
  reader.readAsText(file);
}

function fullRender() {
  if ($("tax")) $("tax").value = state.tax;
  if ($("manager")) $("manager").value = state.manager;
  if ($("buyer")) $("buyer").value = state.buyer;
  if ($("customFileName")) $("customFileName").value = state.fileName || "";

  $("repeatBtn").classList.toggle("active", state.procurementType === "repeat");
  $("nonRepeatBtn").classList.toggle("active", state.procurementType === "non-repeat");

  $("participantNameBtn").classList.toggle("active", state.participantMode === "name");
  $("participantImageBtn").classList.toggle("active", state.participantMode === "image");

  renderParticipant();
  renderRequisition();
  renderHistoryPOs();
  renderPadiData();
  renderPriceRows();
  renderUploads();
  sync();
}
// ===============================================================

function getUniquePOKeys() {
  let uniqueMap = {};
  state.items.forEach(it => {
    let noPr = (it.noPr || "").trim();
    let mat = (it.material || "").trim();
    let key = noPr + "|||" + mat;
    if (noPr === "" && mat === "") return;

    if (!uniqueMap[key]) {
      uniqueMap[key] = { key, noPr, material: mat, itemsList: [] };
    }
    uniqueMap[key].itemsList.push(it);
  });

  let unique = Object.values(uniqueMap);
  if (unique.length === 0) {
    unique.push({ key: "default", noPr: "-", material: "-", itemsList: [{ noPr: "-", item: "-", material: "-", description: "-", qty: "-", uom: "-", plant: "-" }] });
  }
  return unique;
}

function getWinner(it, vendors) {
  let min = Infinity;
  let wIdx = 0;
  (it.prices || []).forEach((p, idx) => {
    let val = num(p);
    if (val > 0 && val < min) {
      min = val;
      wIdx = idx;
    }
  });
  return { index: wIdx, price: min === Infinity ? 0 : min, name: vendors[wIdx] || "" };
}

function renderSteps() {
  const names = ["Requisition", "History PO", "Peserta", "Rekap Harga", "Kesimpulan", "Data Produk & Link", "Approval"];
  $("steps").innerHTML = names.map((n, i) => `<div class="step"><span class="step-num">${i + 1}</span>${n}${i < 6 ? '<span style="margin:0 7px;color:var(--line)">›</span>' : ''}</div>`).join("");
}

function syncVendorsFromParticipants() {
  let activeParticipants = [];

  if (state.procurementType === "repeat") {
    activeParticipants = state.participantMode === "name" ? [state.participantsText[0]] : [state.participantsImage[0]];
  } else {
    if (state.participantMode === "name") {
      activeParticipants = state.participantsText.filter(p => p.notes === "(Menawarkan)");
    } else {
      activeParticipants = state.participantsImage;
    }
  }

  if (state.participantMode === "image") {
    let targetLength = activeParticipants.length || 1;
    if (state.vendors.length !== targetLength) {
      let newVendors = [...state.vendors];
      if (newVendors.length < targetLength) {
        while (newVendors.length < targetLength) newVendors.push("");
        state.items.forEach(it => {
          while (it.prices.length < targetLength) it.prices.push("");
        });
      } else {
        newVendors.splice(targetLength);
        state.items.forEach(it => it.prices.splice(targetLength));
      }
      state.vendors = newVendors;
      renderPriceRows();
    }
  } else {
    state.participantsText.forEach((p, i) => {
      if (!p._id) p._id = "pt_" + i + "_" + Date.now() + "_" + Math.random();
    });

    let newActiveIds = activeParticipants.map(p => p._id);
    if (newActiveIds.length === 0) {
      newActiveIds = ["dummy_empty"];
      activeParticipants = [{ _id: "dummy_empty", name: "" }];
    }

    if (!state.activeVendorIds) state.activeVendorIds = [];

    let nextVendorIds = state.activeVendorIds.filter(id => newActiveIds.includes(id));
    newActiveIds.forEach(id => {
      if (!nextVendorIds.includes(id)) {
        nextVendorIds.push(id);
      }
    });

    let newVendors = [];
    let priceMapping = [];

    nextVendorIds.forEach((id) => {
      let p = activeParticipants.find(x => x._id === id);
      newVendors.push(p ? (p.name || "") : "");
      let oldIdx = state.activeVendorIds.indexOf(id);
      priceMapping.push(oldIdx);
    });

    state.activeVendorIds = nextVendorIds;

    let changed = false;
    if (newVendors.length !== state.vendors.length) {
      changed = true;
    } else {
      for (let i = 0; i < newVendors.length; i++) {
        if (state.vendors[i] !== newVendors[i]) changed = true;
      }
    }

    if (changed) {
      state.vendors = newVendors;
      state.items.forEach(it => {
        let oldPrices = it.prices || [];
        let newPrices = [];
        for (let i = 0; i < newVendors.length; i++) {
          let oldIdx = priceMapping[i];
          newPrices.push((oldIdx >= 0 && oldPrices[oldIdx] !== undefined) ? oldPrices[oldIdx] : "");
        }
        it.prices = newPrices;
      });
      renderPriceRows();
    }
  }
}

function setProcurement(type) {
  state.procurementType = type;
  $("repeatBtn").classList.toggle("active", type === "repeat");
  $("nonRepeatBtn").classList.toggle("active", type === "non-repeat");

  if ($("addItemBtn")) $("addItemBtn").disabled = false;

  const defaultNote = (type === "repeat") ? "(REPEAT ORDER)" : "(Menawarkan)";

  if (type === "repeat") {
    if (state.participantsText.length > 1) state.participantsText.splice(1);
    if (state.participantsImage.length > 1) state.participantsImage.splice(1);
  }

  state.participantsText.forEach(p => p.notes = defaultNote);

  renderParticipant();
  renderRequisition();
  renderHistoryPOs();
  renderPadiData();

  syncVendorsFromParticipants();
  sync();
}

function setParticipantMode(mode) {
  state.participantMode = mode;
  $("participantNameBtn").classList.toggle("active", mode === "name");
  $("participantImageBtn").classList.toggle("active", mode === "image");
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
}

window.addParticipantText = function () {
  state.participantsText.push({ name: "", notes: state.procurementType === "repeat" ? "(REPEAT ORDER)" : "(Menawarkan)" });
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
}
window.removeParticipantText = function (idx) {
  state.participantsText.splice(idx, 1);
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
}
window.addParticipantImage = function () {
  state.participantsImage.push({ name: "", image: null, notes: "" });
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
}
window.removeParticipantImage = function (idx) {
  state.participantsImage.splice(idx, 1);
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
}

function renderParticipant() {
  let html = "";
  let showAddBtn = (state.procurementType !== "repeat");

  const renderNotesFieldText = (p, idx, modeStr) => {
    if (state.procurementType === "repeat") {
      return `<input value="(REPEAT ORDER)" readonly style="width:100%; margin-top:6px; border:none; border-radius:4px; padding:8px 12px; font:inherit; font-size:12px; background:var(--bg); color:var(--muted); font-weight:600;">`;
    } else {
      return `
        <select data-${modeStr}-idx="${idx}" data-${modeStr}-field="notes" style="width:100%; margin-top:6px; border:1px solid var(--line); border-radius:4px; padding:8px 12px; font:inherit; font-size:12px; background:var(--surface); color:var(--ink); cursor:pointer;">
          <option value="(Menawarkan)" ${p.notes === '(Menawarkan)' ? 'selected' : ''}>(Menawarkan)</option>
          <option value="(Tidak Menawarkan)" ${p.notes === '(Tidak Menawarkan)' ? 'selected' : ''}>(Tidak Menawarkan)</option>
        </select>
      `;
    }
  };

  if (state.participantMode === "name") {
    html = state.participantsText.map((p, i) => `
      <div style="border-left:3px solid var(--line); padding-left:12px; margin-bottom:12px; padding-bottom:5px;">
        <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
          <b style="font-size:12px; color:var(--ink);">Peserta ${i + 1}</b>
          ${state.participantsText.length > 1 ? `<button type="button" class="remove-row" onclick="removeParticipantText(${i})">Hapus</button>` : ''}
        </div>
        <div class="grid">
          <label>Nama Peserta / Vendor
            <input data-pt-idx="${i}" data-pt-field="name" value="${esc(p.name)}" placeholder="Nama Vendor...">
          </label>
          <label>Status Penawaran
            ${renderNotesFieldText(p, i, 'pt')}
          </label>
        </div>
      </div>
    `).join("");
    if (showAddBtn) html += `<button type="button" class="small-btn" onclick="addParticipantText()">+ TAMBAH PESERTA</button>`;
  } else {
    html = state.participantsImage.map((p, i) => `
      <div style="border-left:3px solid var(--line); padding-left:12px; margin-bottom:12px; padding-bottom:5px;">
        <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
          <b style="font-size:12px; color:var(--ink);">Peserta ${i + 1}</b>
          ${state.participantsImage.length > 1 ? `<button type="button" class="remove-row" onclick="removeParticipantImage(${i})">Hapus</button>` : ''}
        </div>
        ${uploadMarkup(`participantImageUpload_${i}`, "GAMBAR PESERTA / VENDOR (Klik kotak lalu CTRL+V)", p.image)}
        <div class="grid top-gap">
          <label class="full">Keterangan Tambahan (Opsional)
            <input data-pi-idx="${i}" data-pi-field="notes" value="${esc(p.notes)}" placeholder="Cth: (PENGADAAN REGULER) atau (REPEAT ORDER)" style="width:100%; margin-top:6px; border:1px solid var(--line); border-radius:4px; padding:8px 12px; font:inherit; font-size:12px; background:var(--surface); color:var(--ink);">
          </label>
        </div>
      </div>
    `).join("");
    if (showAddBtn) html += `<button type="button" class="small-btn" onclick="addParticipantImage()">+ TAMBAH PESERTA</button>`;
  }

  $("participantArea").innerHTML = html;

  if (state.participantMode === "name") {
    $("participantArea").querySelectorAll("[data-pt-idx]").forEach(el => {
      el.addEventListener("input", (e) => {
        let idx = Number(e.target.dataset.ptIdx);
        let field = e.target.dataset.ptField;
        state.participantsText[idx][field] = e.target.value;
        syncVendorsFromParticipants();
        sync();
      });
    });
  } else {
    $("participantArea").querySelectorAll("[data-pi-idx]").forEach(el => {
      el.addEventListener("input", (e) => {
        let idx = Number(e.target.dataset.piIdx);
        let field = e.target.dataset.piField;
        state.participantsImage[idx][field] = e.target.value;
        syncVendorsFromParticipants();
        sync();
      });
    });
    state.participantsImage.forEach((p, i) => {
      bindUpload(`participantImageUpload_${i}`, d => {
        state.participantsImage[i].image = d;
        renderParticipant();
        sync();
      });
    });
  }
}

function uploadMarkup(id, label, data) {
  if (data) return `<div class="image-preview"><img src="${data}" alt="${esc(label)}"><button class="remove-image" type="button" onclick="removeImage('${id}')">Hapus</button></div>`;
  return `<label class="upload paste-target" id="${id}" tabindex="0" title="Klik area ini lalu tekan CTRL+V untuk Paste gambar">
             <span class="upload-icon">＋</span><b>${label}</b>
             <small>JPG, PNG, WEBP • Klik Upload atau <b>CTRL+V</b> (Paste)</small>
             <input type="file" accept="image/jpeg,image/png,image/webp">
          </label>`;
}

function processImageFile(file, callback) {
  if (file.size > 5 * 1024 * 1024) { showError("Ukuran file maksimal 5 MB."); return; }
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) { showError("Format gambar tidak didukung."); return; }
  const r = new FileReader();
  r.onload = () => callback(r.result);
  r.readAsDataURL(file);
}

function bindUpload(containerId, callback) {
  const el = $(containerId); if (!el) return;
  const input = el.querySelector("input[type=file]");

  if (input) {
    input.addEventListener("change", () => {
      const file = input.files[0]; if (!file) return;
      processImageFile(file, callback);
      input.value = "";
    });
  }

  el.addEventListener("focus", () => {
    activeUploadBoxId = containerId;
    el.style.borderColor = "var(--primary)";
    el.style.backgroundColor = "var(--primary-soft)";
  });
  el.addEventListener("blur", () => {
    if (activeUploadBoxId === containerId) activeUploadBoxId = null;
    el.style.borderColor = "";
    el.style.backgroundColor = "";
  });

  el._uploadCallback = callback;
}

document.addEventListener("paste", function (e) {
  if (!activeUploadBoxId) return;
  const items = (e.clipboardData || e.originalEvent.clipboardData).items;
  let imageFile = null;

  for (let index in items) {
    let item = items[index];
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      imageFile = item.getAsFile();
      break;
    }
  }

  if (imageFile) {
    e.preventDefault();
    const activeEl = $(activeUploadBoxId);
    if (activeEl && activeEl._uploadCallback) {
      processImageFile(imageFile, activeEl._uploadCallback);
    }
  }
});


function removeImage(which) {
  if (which.startsWith("participantImageUpload_")) {
    const i = Number(which.split("_")[1]);
    if (state.participantsImage[i]) state.participantsImage[i].image = null;
    renderParticipant(); sync();
    return;
  }
  if (which.startsWith("histPO_")) {
    const i = Number(which.split("_")[1]);
    let uniquePOs = getUniquePOKeys();
    if (uniquePOs[i]) state.historyPOs[uniquePOs[i].key] = null;
    renderHistoryPOs(); sync();
    return;
  }
  if (which.startsWith("padiPO_")) {
    let parts = which.split("_");
    let i = Number(parts[1]);
    let type = parts[2];
    let uniquePOs = getUniquePOKeys();
    if (uniquePOs[i]) {
      let key = uniquePOs[i].key;
      if (type === "pemenang") {
        state.padiData[key].pemenang.image = null;
      } else if (type === "pembanding") {
        let idx = Number(parts[3]);
        state.padiData[key].pembanding[idx].image = null;
      }
    }
    renderPadiData(); sync();
    return;
  }
  if (which === "managerSignature") state.managerSignature = null;
  if (which === "buyerSignature") state.buyerSignature = null;
  renderUploads(); sync();
}

window.addPembanding = function (key) {
  if (!state.padiData[key]) state.padiData[key] = { pemenang: { date: "", link: "", image: null }, pembanding: [] };
  state.padiData[key].pembanding.push({ date: "", link: "", image: null });
  renderPadiData(); sync();
};

window.removePembanding = function (key, idx) {
  if (state.padiData[key] && state.padiData[key].pembanding) {
    state.padiData[key].pembanding.splice(idx, 1);
  }
  renderPadiData(); sync();
};

function renderHistoryPOs() {
  let uniquePOs = getUniquePOKeys();
  let showTable = state.items.length > 1;

  $("historyUpload").innerHTML = uniquePOs.map((u, i) => `
    <div class="item-card">
      ${showTable ? `
      <div class="table-scroll" style="margin-bottom:8px;">
        <table>
          <thead>
            <tr>
              <th style="text-align:center; min-width:140px;">NO PR</th>
              <th style="text-align:center; min-width:70px;">ITEM</th>
              <th style="text-align:center; min-width:140px;">MATERIAL</th>
              <th style="text-align:center; min-width:250px;">DESKRIPSI</th>
              <th style="text-align:center; min-width:70px;">QTY</th>
              <th style="text-align:center; min-width:70px;">UOM</th>
              <th style="text-align:center; min-width:120px;">PLANT</th>
            </tr>
          </thead>
          <tbody>
            ${u.itemsList.map(it => `
              <tr>
                <td style="text-align:center;">${esc(it.noPr)}</td>
                <td style="text-align:center;">${esc(it.item)}</td>
                <td style="text-align:center;">${esc(it.material)}</td>
                <td>${esc(it.description)}</td>
                <td style="text-align:center;">${esc(it.qty)}</td>
                <td style="text-align:center;">${esc(it.uom)}</td>
                <td style="text-align:center;">${esc(it.plant)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      ` : ``} 

      <div id="hist_upload_${i}">
        ${uploadMarkup(`histPO_${i}`, "UPLOAD HISTORY PO (Klik lalu CTRL+V)", state.historyPOs[u.key])}
      </div>
    </div>
  `).join("");

  uniquePOs.forEach((u, i) => {
    bindUpload(`histPO_${i}`, d => { state.historyPOs[u.key] = d; renderHistoryPOs(); sync(); });
  });
}

function renderPadiData() {
  if (!state.padiData) state.padiData = {};
  let uniquePOs = getUniquePOKeys();

  if ($("padiDate") && $("padiDate").parentElement.parentElement.classList.contains("grid")) {
    $("padiDate").parentElement.parentElement.style.display = "none";
  }

  $("padiUpload").innerHTML = uniquePOs.map((u, i) => {
    if (!state.padiData[u.key] || !state.padiData[u.key].pemenang) {
      state.padiData[u.key] = { pemenang: { date: "", link: "", image: null }, pembanding: [] };
    }
    let pd = state.padiData[u.key];
    let showTable = state.items.length > 1;

    let html = `
      <div class="item-card">
        ${showTable ? `
        <div class="table-scroll" style="margin-bottom:8px;">
          <table>
            <thead>
              <tr>
                <th style="text-align:center; min-width:140px;">NO PR</th>
                <th style="text-align:center; min-width:70px;">ITEM</th>
                <th style="text-align:center; min-width:140px;">MATERIAL</th>
                <th style="text-align:center; min-width:250px;">DESKRIPSI</th>
                <th style="text-align:center; min-width:70px;">QTY</th>
                <th style="text-align:center; min-width:70px;">UOM</th>
                <th style="text-align:center; min-width:120px;">PLANT</th>
              </tr>
            </thead>
            <tbody>
              ${u.itemsList.map(it => `
                <tr>
                  <td style="text-align:center;">${esc(it.noPr)}</td>
                  <td style="text-align:center;">${esc(it.item)}</td>
                  <td style="text-align:center;">${esc(it.material)}</td>
                  <td>${esc(it.description)}</td>
                  <td style="text-align:center;">${esc(it.qty)}</td>
                  <td style="text-align:center;">${esc(it.uom)}</td>
                  <td style="text-align:center;">${esc(it.plant)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        ` : ``} 
    `;

    if (state.procurementType === "repeat") {
      html += `
        <div class="grid" style="margin-bottom:12px;">
          <label>Tanggal Screenshot<input type="date" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="date" value="${esc(pd.pemenang.date)}"></label>
          <label>Link / URL Referensi<input type="text" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="link" value="${esc(pd.pemenang.link)}"></label>
        </div>
        <div id="padi_upload_container_${i}_pemenang">
          ${uploadMarkup(`padiPO_${i}_pemenang`, "SCREENSHOT PADI (Klik lalu CTRL+V)", pd.pemenang.image)}
        </div>
      </div>`;
    }
    else {
      html += `
        <div style="margin-top:14px;">
          <div style="font-weight:700; font-size:11px; color:var(--muted);">VENDOR PEMBANDING</div>
        </div>
        
        ${pd.pembanding.map((pmb, idx) => `
          <div style="border-left:3px solid var(--line); padding-left:12px; margin-top:12px; padding-bottom:5px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <b style="font-size:11px; color:var(--ink);">Pembanding ${idx + 1}</b>
              <button type="button" class="remove-row" onclick="removePembanding('${u.key}', ${idx})">Hapus</button>
            </div>
            <div class="grid" style="margin-bottom:8px;">
              <label>Tanggal Screenshot<input type="date" data-padi-key="${u.key}" data-padi-type="pembanding" data-padi-idx="${idx}" data-padi-field="date" value="${esc(pmb.date)}"></label>
              <label>Link / URL Referensi<input type="text" data-padi-key="${u.key}" data-padi-type="pembanding" data-padi-idx="${idx}" data-padi-field="link" value="${esc(pmb.link)}"></label>
            </div>
            <div id="padi_upload_container_${i}_pembanding_${idx}">
              ${uploadMarkup(`padiPO_${i}_pembanding_${idx}`, "SCREENSHOT PEMBANDING (Klik lalu CTRL+V)", pmb.image)}
            </div>
          </div>
        `).join("")}

        <div style="margin-top:14px;">
          <button type="button" class="small-btn" onclick="addPembanding('${u.key}')">+ TAMBAH PEMBANDING</button>
        </div>

        <div style="margin-top:18px; padding-top:12px; border-top:1px dashed var(--line); font-weight:700; font-size:11px; color:var(--ink);">VENDOR PEMENANG</div>
        <div class="grid" style="margin-bottom:12px; margin-top:8px;">
          <label>Tanggal Screenshot<input type="date" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="date" value="${esc(pd.pemenang.date)}"></label>
          <label>Link / URL Referensi<input type="text" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="link" value="${esc(pd.pemenang.link)}"></label>
        </div>
        <div id="padi_upload_container_${i}_pemenang">
          ${uploadMarkup(`padiPO_${i}_pemenang`, "SCREENSHOT PEMENANG (Klik lalu CTRL+V)", pd.pemenang.image)}
        </div>
      </div>`;
    }

    return html;
  }).join("");

  $("padiUpload").querySelectorAll("[data-padi-key]").forEach(el => {
    el.addEventListener("input", (e) => {
      let k = e.target.dataset.padiKey;
      let type = e.target.dataset.padiType;
      let f = e.target.dataset.padiField;
      if (type === "pemenang") {
        state.padiData[k].pemenang[f] = e.target.value;
      } else {
        let idx = Number(e.target.dataset.padiIdx);
        state.padiData[k].pembanding[idx][f] = e.target.value;
      }
      sync();
    });
  });

  uniquePOs.forEach((u, i) => {
    let pd = state.padiData[u.key];
    bindUpload(`padiPO_${i}_pemenang`, d => { pd.pemenang.image = d; renderPadiData(); sync(); });
    pd.pembanding.forEach((pmb, idx) => {
      bindUpload(`padiPO_${i}_pembanding_${idx}`, d => { pmb.image = d; renderPadiData(); sync(); });
    });
  });
}

function renderUploads() {
  renderHistoryPOs();
  renderPadiData();
  renderParticipant();
  $("managerSignature").innerHTML = uploadMarkup("managerSignature", "TTD MANAGER (Klik lalu CTRL+V)", state.managerSignature);
  bindUpload("managerSignature", d => { state.managerSignature = d; renderUploads(); sync() });
  $("buyerSignature").innerHTML = uploadMarkup("buyerSignature", "TTD BUYER (Klik lalu CTRL+V)", state.buyerSignature);
  bindUpload("buyerSignature", d => { state.buyerSignature = d; renderUploads(); sync() });
}

function renderRequisition() {
  $("requisitionRows").innerHTML = `
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th style="text-align:center; min-width:160px;">NO PR</th>
            <th style="text-align:center; min-width:80px;">ITEM</th>
            <th style="text-align:center; min-width:160px;">MATERIAL</th>
            <th style="text-align:center; min-width:280px;">DESKRIPSI</th>
            <th style="text-align:center; min-width:80px;">QTY</th>
            <th style="text-align:center; min-width:90px;">UOM</th>
            <th style="text-align:center; min-width:140px;">PLANT</th>
            ${state.items.length > 1 ? `<th style="text-align:center; min-width:70px;">Aksi</th>` : ""}
          </tr>
        </thead>
        <tbody>
          ${state.items.map((it, i) => `
            <tr>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="noPr" value="${esc(it.noPr)}" placeholder="No PR"></td>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="item" value="${esc(it.item)}" placeholder="Item"></td>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="material" value="${esc(it.material)}" placeholder="Material"></td>
              <td><textarea style="width:100%; border:none; background:transparent; resize:none;" data-item="${i}" data-key="description" rows="3" placeholder="Deskripsi...">${esc(it.description)}</textarea></td>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="qty" value="${esc(it.qty)}" inputmode="numeric" placeholder="Qty"></td>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="uom" value="${esc(it.uom)}" placeholder="UOM"></td>
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="plant" value="${esc(it.plant)}" placeholder="Plant"></td>
              ${state.items.length > 1 ? `<td style="text-align:center; vertical-align:middle;"><button type="button" class="remove-row" data-remove="${i}">HAPUS</button></td>` : ""}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  $("requisitionRows").querySelectorAll("[data-item]").forEach(el => {
    el.addEventListener("input", () => {
      const i = Number(el.dataset.item), k = el.dataset.key;
      state.items[i][k] = el.value;
      sync();
    });

    if (["noPr", "item", "material", "description", "qty", "uom", "plant"].includes(el.dataset.key)) {
      el.addEventListener("change", () => {
        renderHistoryPOs();
        renderPadiData();
        sync();
      });
    }
  });

  $("requisitionRows").querySelectorAll("[data-remove]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.items.splice(Number(btn.dataset.remove), 1);
      renderRequisition();
      renderHistoryPOs();
      renderPadiData();
      renderPriceRows();
      sync();
    });
  });
}

function renderPriceRows() {
  let scrollPos = 0;
  const containerEl = $("priceRows");
  if (containerEl) {
    const scrollEl = containerEl.querySelector(".table-scroll");
    if (scrollEl) scrollPos = scrollEl.scrollLeft;
  }

  let vendorHeaders = state.vendors.map((v, idx) => {
    let readOnlyAttr = (state.participantMode === "name")
      ? `readonly style="width:140px; border:none; background:transparent; padding:6px; text-align:center; font-weight:600; font-size:11px; outline:none; color:var(--ink);" title="Diambil otomatis dari bagian Peserta"`
      : `style="width:140px; border:1px solid var(--line); border-radius:4px; padding:6px; text-align:center; font-weight:600; font-size:11px; color:var(--ink); background:var(--surface);" title="Ketik Nama Vendor"`;

    return `
    <th colspan="2" style="text-align:center;">
      <div style="display:flex; align-items:center; justify-content:center; gap:5px;">
        <input type="text" data-vendor-name="${idx}" value="${esc(v)}" placeholder="Nama Vendor" ${readOnlyAttr}>
      </div>
    </th>
    `
  }).join("");

  let vendorSubHeaders = state.vendors.map(() => `
    <th style="text-align:center; min-width:90px;">SATUAN</th>
    <th style="text-align:center; min-width:100px;">TOTAL</th>
  `).join("");

  let tbody = state.items.map((it, i) => {
    let lastPOHtml = "";
    if (it.hasLastPO) {
      lastPOHtml = `
         <td style="min-width:100px;"><input type="text" data-price="${i}" data-key="lastPOSatuan" value="${it.lastPOSatuan ? idr(it.lastPOSatuan) : ""}" style="width:100%; border:none; background:transparent; text-align:center;" placeholder="Satuan"></td>
         <td style="min-width:130px;"><input type="date" data-price="${i}" data-key="lastPOTanggal" value="${esc(it.lastPOTanggal)}" style="width:100%; border:none; background:transparent; text-align:center;"></td>
         <td style="min-width:140px;"><input type="text" data-price="${i}" data-key="lastPOVendor" value="${esc(it.lastPOVendor)}" style="width:100%; border:none; background:transparent; text-align:center;" placeholder="Vendor"></td>
       `;
    } else {
      lastPOHtml = `
         <td colspan="3" style="min-width:270px;"><input type="text" data-price="${i}" data-key="lastPONote" value="${esc(it.lastPONote)}" style="width:100%; border:none; background:transparent; text-align:center; font-style:italic;" placeholder="Cth: Tidak ada history PO"></td>
       `;
    }

    let winnerInfo = getWinner(it, state.vendors);

    let vendorCells = state.vendors.map((v, vIdx) => {
      let price = it.prices[vIdx] || "";
      let total = num(it.qty) * num(price);
      let bg = vIdx === winnerInfo.index && price ? "background:#dcfce7; font-weight:600;" : "";
      return `
         <td style="${bg}"><input type="text" data-price-vendor="${i}-${vIdx}" value="${price ? idr(price) : ""}" style="width:100%; border:none; background:transparent; text-align:center; font-weight:inherit;" placeholder="0"></td>
         <td style="text-align:center; ${bg}">${idr(total)}</td>
       `;
    }).join("");

    return `
      <tr>
        <td style="text-align:center;">${esc(it.noPr)}</td>
        <td style="text-align:center;">${esc(it.item)}</td>
        <td style="text-align:center;">${esc(it.material)}</td>
        <td>${esc(it.description)}</td>
        <td style="text-align:center;">${esc(it.qty)}</td>
        <td style="text-align:center;">${esc(it.uom)}</td>
        <td style="min-width:130px;"><input type="text" data-price="${i}" data-key="valuationPrice" value="${it.valuationPrice ? idr(it.valuationPrice) : ""}" style="width:100%; border:none; background:transparent; text-align:center;" placeholder="0"></td>
        
        <td style="text-align:center; vertical-align:middle; min-width:80px;">
           <label style="cursor:pointer; font-weight:600; font-size:11px; display:flex; align-items:center; justify-content:center; gap:5px;"><input type="checkbox" data-po-toggle="${i}" ${it.hasLastPO ? "checked" : ""} style="width:14px; height:14px; margin:0; cursor:pointer;"> Ada</label>
        </td>
        
        ${lastPOHtml}
        ${vendorCells}
      </tr>
    `;
  }).join("");

  let vendorCount = state.vendors.length;
  let tableClass = vendorCount > 3 ? "rekap-table-small" : (vendorCount > 2 ? "rekap-table-medium" : "");

  $("priceRows").innerHTML = `
    <div class="table-scroll" style="margin-bottom:10px;">
      <table class="${tableClass}" style="white-space:nowrap;">
        <thead>
          <tr>
            <th rowspan="2" style="text-align:center; min-width:150px;">NO PR</th>
            <th rowspan="2" style="text-align:center; min-width:70px;">ITEM</th>
            <th rowspan="2" style="text-align:center; min-width:150px;">MATERIAL</th>
            <th rowspan="2" style="text-align:center; min-width:280px;">DESKRIPSI</th>
            <th rowspan="2" style="text-align:center; min-width:70px;">QTY</th>
            <th rowspan="2" style="text-align:center; min-width:80px;">UOM</th>
            <th rowspan="2" style="text-align:center; min-width:140px;">VALUATION PRICE/<br>NILAI PR</th>
            <th rowspan="2" style="text-align:center; min-width:90px;">STATUS<br>LAST PO</th>
            <th colspan="3" style="text-align:center;">LAST PO<br>(jika ada)</th>
            ${vendorHeaders}
          </tr>
          <tr>
            <th style="text-align:center;">SATUAN</th>
            <th style="text-align:center;">TANGGAL</th>
            <th style="text-align:center;">VENDOR</th>
            ${vendorSubHeaders}
          </tr>
        </thead>
        <tbody>
          ${tbody}
        </tbody>
      </table>
    </div>
  `;

  const container2 = $("priceRows");

  const newScrollEl = container2.querySelector(".table-scroll");
  if (newScrollEl) newScrollEl.scrollLeft = scrollPos;

  container2.querySelectorAll("[data-vendor-name]").forEach(el => {
    el.addEventListener("input", () => {
      state.vendors[Number(el.dataset.vendorName)] = el.value;
      sync();
    });
  });

  container2.querySelectorAll("[data-po-toggle]").forEach(el => {
    el.addEventListener("change", () => {
      let i = Number(el.dataset.poToggle);
      state.items[i].hasLastPO = el.checked;
      renderPriceRows();
      sync();
    });
  });

  container2.querySelectorAll("[data-price]").forEach(el => {
    el.addEventListener("input", () => {
      let i = Number(el.dataset.price), k = el.dataset.key;
      if (k === "valuationPrice" || k === "lastPOSatuan") {
        state.items[i][k] = el.value.replace(/[^\d]/g, "");
      } else {
        state.items[i][k] = el.value;
      }
      sync();
    });
    el.addEventListener("change", () => renderPriceRows());
  });

  container2.querySelectorAll("[data-price-vendor]").forEach(el => {
    el.addEventListener("input", () => {
      let [i, vIdx] = el.dataset.priceVendor.split("-");
      state.items[i].prices[vIdx] = el.value.replace(/[^\d]/g, "");
      sync();
    });
    el.addEventListener("change", () => renderPriceRows());
  });
}

function calcItemData(it, tax, vendors) {
  const q = num(it.qty), valuation = num(it.valuationPrice);
  const winner = getWinner(it, vendors);
  const unit = winner.price;
  const totalExcl = q * unit, totalIncl = totalExcl + (totalExcl * tax / 100);
  const savingUnit = valuation - unit;
  const savingTotal = savingUnit * q, prValue = q * valuation;
  return { q, valuation, unit, totalExcl, totalIncl, savingUnit, savingTotal, prValue, winnerName: winner.name };
}

function sync() {
  try {
    const taxEl = $("tax");
    const tax = num(taxEl ? taxEl.value : 11);

    const rows = state.items.map(it => {
      const q = num(it.qty), valuation = num(it.valuationPrice);
      const winner = getWinner(it, state.vendors);
      const unit = winner.price;
      const totalExcl = q * unit, totalIncl = totalExcl + (totalExcl * tax / 100);
      const savingUnit = valuation - unit;
      const savingTotal = savingUnit * q, prValue = q * valuation;
      return { q, valuation, unit, totalExcl, totalIncl, savingUnit, savingTotal, prValue, winnerName: winner.name };
    });

    if ($("conclusionTable")) {
      $("conclusionTable").className = "rekap-table-medium";
      $("conclusionTable").innerHTML = `
        <thead>
          <tr>
            <th rowspan="2" style="text-align:center;">NO PR</th>
            <th rowspan="2" style="text-align:center;">ITEM</th>
            <th rowspan="2" style="text-align:center;">MATERIAL</th>
            <th rowspan="2" style="text-align:center;">DESKRIPSI</th>
            <th rowspan="2" style="text-align:center;">QTY</th>
            <th rowspan="2" style="text-align:center;">UOM</th>
            <th colspan="4" style="text-align:center;">PEMENANG</th>
            <th colspan="3" style="text-align:center;">POTENSI SAVING</th>
          </tr>
          <tr>
            <th style="text-align:center;">NAMA VENDOR</th>
            <th style="text-align:center;">SATUAN</th>
            <th style="text-align:center;">TOTAL (EXCL. TAX)</th>
            <th style="text-align:center;">TOTAL (INCL. TAX)</th>
            <th style="text-align:center;">SATUAN (Rp.)</th>
            <th style="text-align:center;">TOTAL (Rp.)</th>
            <th style="text-align:center;">%</th>
          </tr>
        </thead>
        <tbody>
          ${state.items.map((it, i) => {
        const x = rows[i];
        const pct = x.prValue ? ((x.savingTotal / x.prValue) * 100).toFixed(2).replace('.', ',') + '%' : '0,00%';

        const finalVendor = x.winnerName;

        return `<tr>${[
          it.noPr, it.item, it.material, it.description, it.qty, it.uom,
          finalVendor, idr(x.unit), idr(x.totalExcl), idr(x.totalIncl),
          idr(x.savingUnit), idr(x.savingTotal), pct
        ].map((v, idx) => `<td style="text-align:${idx === 3 ? 'left' : 'center'};">${esc(v) || "-"}</td>`).join("")}</tr>`;
      }).join("")}
        </tbody>
      `;
    }

    saveToLocal();

  } catch (e) {
    console.error("Terjadi error di fungsi sync:", e);
  }
}

function getData() {
  return {
    procurementType: state.procurementType,
    participantMode: state.participantMode,
    vendors: JSON.parse(JSON.stringify(state.vendors)),
    items: JSON.parse(JSON.stringify(state.items)),

    historyPOsData: getUniquePOKeys().map(u => ({
      ...u,
      image: state.historyPOs[u.key] || null
    })),

    padiDataList: getUniquePOKeys().map(u => {
      let pd = state.padiData[u.key] || { pemenang: { date: "", link: "", image: null }, pembanding: [] };
      return {
        ...u,
        pemenang: pd.pemenang || { date: "", link: "", image: null },
        pembanding: pd.pembanding || []
      };
    }),

    participantsText: JSON.parse(JSON.stringify(state.participantsText)),
    participantsImage: JSON.parse(JSON.stringify(state.participantsImage)),

    tax: num(state.tax || 11),
    manager: state.manager || "",
    buyer: state.buyer || "",
    managerSignature: state.managerSignature,
    buyerSignature: state.buyerSignature,
    fileName: state.fileName || ""
  };
}

function validate() {
  const d = getData(), e = [];
  d.items.forEach((it, i) => {
    const n = i + 1;
    ["noPr", "item", "material", "description", "uom", "plant"].forEach(k => { if (!it[k]) e.push(`Barang #${n}: ${k} wajib diisi.`) });
    if (!it.qty || !Number.isFinite(num(it.qty))) e.push(`Barang #${n}: QTY harus angka.`);
    if (!it.valuationPrice || !Number.isFinite(num(it.valuationPrice))) e.push(`Barang #${n}: Valuation Price wajib diisi.`);
  });

  if (d.participantMode === "name") {
    d.participantsText.forEach((p, idx) => {
      if (!p.name || !p.name.trim()) e.push(`Peserta ${idx + 1}: Nama Peserta / Vendor wajib diisi.`);
    });
  } else if (d.participantMode === "image") {
    d.participantsImage.forEach((p, idx) => {
      if (!p.image) e.push(`Peserta ${idx + 1}: Gambar wajib diupload.`);
    });
    d.vendors.forEach((v, idx) => {
      if (!v || !v.trim()) e.push(`Rekap Harga: Nama Vendor ke-${idx + 1} wajib diisi manual.`);
    });
  }

  d.padiDataList.forEach((pd, idx) => {
    let n = idx + 1;
    if (d.procurementType === "repeat") {
      if (!pd.pemenang.image) e.push(`Data Produk & Link Kelompok #${n}: Silakan upload screenshot.`);
    } else {
      if (!pd.pemenang.image) e.push(`Data Produk & Link Baris #${n} (Pemenang): Silakan upload screenshot.`);
      pd.pembanding.forEach((pmb, pidx) => {
        let m = pidx + 1;
        if (!pmb.image) {
          e.push(`Data Produk & Link Baris #${n} (Pembanding ${m}): Screenshot produk pembanding wajib diupload.`);
        }
      });
    }
  });

  if (!d.manager) e.push("Nama Manager wajib diisi.");
  if (!d.buyer) e.push("Nama Buyer wajib diisi.");
  return e;
}

function showErrors(e) {
  if ($("errors")) {
    $("errors").innerHTML = e.length ? e.map(x => `• ${esc(x)}`).join("<br>") : "";
    $("errors").classList.toggle("hidden", !e.length);
  }
}
function showError(e) { showErrors([e]); }

function tableOptions(fontSize = 5.1) {
  return {
    theme: "grid",
    styles: { font: "helvetica", fontSize, cellPadding: 1.05, lineColor: [0, 0, 0], lineWidth: .18, overflow: "linebreak", textColor: [0, 0, 0] },
    headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle" },
    bodyStyles: { valign: "middle" },
    margin: { left: 9, right: 9, bottom: 50 },
    tableLineColor: [0, 0, 0],
    tableLineWidth: .18,
    pageBreak: 'auto',
    rowPageBreak: 'avoid'
  };
}

function tableOptionsRekap(fontSize) {
  let base = tableOptions(fontSize);
  base.rowPageBreak = 'auto';
  return base;
}

function checkPageBreak(doc, currentY, requiredSpace) {
  if (currentY > 16 && (currentY + requiredSpace > 238)) {
    doc.addPage();
    return 16;
  }
  return currentY;
}

function checkPageBreakLandscape(doc, currentY, requiredSpace) {
  if (currentY > 16 && (currentY + requiredSpace > 190)) {
    doc.addPage('a4', 'landscape');
    return 16;
  }
  return currentY;
}

function estimatePadiTableHeight(doc, items, showTable) {
  if (!showTable || !items || items.length === 0) return 0;
  const widths = [23, 12, 25, 76, 10, 12, 34];
  const fontSize = 8.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(fontSize);

  let height = 8;
  items.forEach(it => {
    const values = [it.noPr, it.item, it.material, it.description, it.qty, it.uom, it.plant];
    const lines = values.reduce((max, value, index) => {
      const text = value === null || value === undefined || value === "" ? "-" : String(value);
      return Math.max(max, doc.splitTextToSize(text, widths[index] - 3).length);
    }, 1);
    height += Math.max(6, lines * 3.5 + 4);
  });
  return height + 3;
}

function estimatePadiTextHeight(doc, item, width) {
  if (!item) return 0;
  let height = item.date ? 4 : 0;
  const link = item.link ? item.link.trim() : "";
  if (link) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    height += 4 + doc.splitTextToSize(link, width).length * 3 + 2;
  }
  return height;
}

function getPadiGridLayout(itemCount) {
  let columns = itemCount >= 3 ? 3 : itemCount;
  let cellW = 192 / columns;
  let defaultImgH = columns === 1 ? 60 : (columns === 2 ? 45 : 35);
  return {
    columns,
    cellW,
    imageW: cellW - 4,
    textW: cellW - 4,
    defaultImgH,
    minImgH: 35
  };
}

function estimatePadiGridHeight(doc, title, itemsArray) {
  if (!itemsArray || itemsArray.length === 0) return 0;
  const layout = getPadiGridLayout(itemsArray.length);
  let height = title ? 6 : 0; // Tambahkan tinggi judul jika ada
  for (let rowStart = 0; rowStart < itemsArray.length; rowStart += layout.columns) {
    const chunk = itemsArray.slice(rowStart, rowStart + layout.columns);
    const rowHasImage = chunk.some(item => item.image);
    let maxTextH = 0;
    chunk.forEach(item => {
      const textH = estimatePadiTextHeight(doc, item, layout.textW);
      if (textH > maxTextH) maxTextH = textH;
    });
    height += (rowHasImage ? layout.defaultImgH + 2 : 0) + maxTextH + 5;
  }
  return height + 4;
}

function estimateHistoryPORequiredSpace(doc, entry, showTable) {
  if (!entry) return 20;
  let tableH = estimatePadiTableHeight(doc, entry.itemsList, showTable);
  if (showTable && tableH > 0) tableH += 4;
  let contentH = entry.image ? (40 + 8 + 4) : 15;
  return tableH + contentH;
}

function getAdaptiveSpace(doc, currentY, defaultImgH, extraH, minImgH) {
  let spaceLeft = 238 - currentY;
  let needed = defaultImgH + extraH;

  if (spaceLeft >= needed) {
    return { y: currentY, imgH: defaultImgH };
  } else if (spaceLeft >= minImgH + extraH) {
    return { y: currentY, imgH: spaceLeft - extraH };
  } else {
    doc.addPage();
    return { y: 16, imgH: defaultImgH };
  }
}

function sectionTitle(doc, text, y) {
  doc.setFont("helvetica", "bold"); doc.setFontSize(8.8); doc.setTextColor(0, 0, 0);
  doc.text(text, 9, y);
  return y + 6;
}

function formatDate(s) {
  if (!s) return "-";
  const d = new Date(s + "T00:00:00");
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric" });
}
function formatDateLong(s) {
  if (!s) return "-";
  const d = new Date(s + "T00:00:00");
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}

function addImage(doc, dataUrl, x, y, maxW, maxH, alignX = "center", alignY = "top") {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const r = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
      const w = img.naturalWidth * r, h = img.naturalHeight * r;
      const finalX = alignX === "left" ? x : x + (maxW - w) / 2;
      const finalY = alignY === "top" ? y : y + (maxH - h) / 2;

      let format = "JPEG";
      if (dataUrl.startsWith("data:image/png")) format = "PNG";
      if (dataUrl.startsWith("data:image/webp")) format = "WEBP";

      try {
        doc.addImage(dataUrl, format, finalX, finalY, w, h);
      } catch (e) {
        console.error("jsPDF AddImage error:", e);
      }
      resolve({ w: w, h: h, finalX: finalX, finalY: finalY });
    };
    img.onerror = () => resolve({ w: 0, h: 0, finalX: x, finalY: y });
    img.src = dataUrl;
  });
}

async function drawFooterOnPage(doc, pageNum, data, isLandscape) {
  doc.setPage(pageNum);

  let ax, aw, ah, col, ay;
  if (isLandscape) {
    ax = 240; aw = 48; ah = 29; col = 24; ay = 175;
  } else {
    ax = 153; aw = 48; ah = 29; col = 24; ay = 253;
  }

  doc.setFont("helvetica", "bold"); doc.setFontSize(6.5);
  doc.setDrawColor(0, 0, 0); doc.setTextColor(0, 0, 0);

  doc.rect(ax, ay, aw, ah);
  doc.line(ax + col, ay, ax + col, ay + ah);
  doc.line(ax, ay + 7, ax + aw, ay + 7);
  doc.line(ax, ay + 22, ax + aw, ay + 22);

  doc.text("Manager", ax + col / 2, ay + 4.7, { align: "center" });
  doc.text("Buyer", ax + col + col / 2, ay + 4.7, { align: "center" });

  if (data.managerSignature) await addImage(doc, data.managerSignature, ax + 2, ay + 8, 20, 12, "center");
  if (data.buyerSignature) await addImage(doc, data.buyerSignature, ax + col + 2, ay + 8, 20, 12, "center");

  doc.setFont("helvetica", "normal"); doc.setFontSize(6.2);
  doc.text(data.manager || "-", ax + col / 2, ay + 26.5, { align: "center" });
  doc.text(data.buyer || "-", ax + col + col / 2, ay + 26.5, { align: "center" });
}

async function buildPdf(data) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const M = 9;

  let pageOrientations = [];
  pageOrientations.push("portrait");

  doc.setFont("helvetica", "bold"); doc.setFontSize(12);
  doc.text("PENGADAAN LANGSUNG VIA PADI UMKM", 105, 15, { align: "center" });
  let y = 26;

  const originalAddPage = doc.addPage.bind(doc);
  doc.addPage = function (format, orientation) {
    originalAddPage(format, orientation);
    pageOrientations.push(orientation === 'landscape' ? 'landscape' : 'portrait');
  };

  y = sectionTitle(doc, "1. PERMINTAAN REQUISITION", y);
  doc.autoTable({
    ...tableOptions(8.5),
    startY: y,
    head: [["NO PR", "ITEM", "MATERIAL", "DESKRIPSI", "QTY", "UOM", "PLANT"]],
    body: data.items.map(it => [it.noPr, it.item, it.material, it.description, it.qty, it.uom, it.plant]),
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: 0.18 },
    bodyStyles: { valign: "middle", textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.18, cellPadding: 2 },
    columnStyles: {
      0: { halign: "center", cellWidth: 23 },
      1: { halign: "center", cellWidth: 12 },
      2: { halign: "center", cellWidth: 25 },
      3: { halign: "left", cellWidth: 76 },
      4: { halign: "center", cellWidth: 10 },
      5: { halign: "center", cellWidth: 12 },
      6: { halign: "center", cellWidth: 34 }
    }
  });
  y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 7;

  let showTableHistory = data.items.length > 1;
  const firstHistEntry = (data.historyPOsData && data.historyPOsData.length > 0) ? data.historyPOsData[0] : null;
  let firstHistReq = firstHistEntry ? estimateHistoryPORequiredSpace(doc, firstHistEntry, showTableHistory) : 25;

  y = checkPageBreak(doc, y, 6 + firstHistReq);
  y = sectionTitle(doc, "2. HISTORY PO", y);

  for (let i = 0; i < data.historyPOsData.length; i++) {
    let u = data.historyPOsData[i];
    
    // PERBAIKAN: Hitung sekaligus kebutuhan ruang untuk tabel + gambar History PO agar tidak terpisah
    let histReq = estimateHistoryPORequiredSpace(doc, u, showTableHistory);
    y = checkPageBreak(doc, y, histReq + 10); 

    if (showTableHistory) {
      doc.autoTable({
        ...tableOptions(8.5),
        startY: y,
        head: [["NO PR", "ITEM", "MATERIAL", "DESKRIPSI", "QTY", "UOM", "PLANT"]],
        body: u.itemsList.map(it => [it.noPr, it.item, it.material, it.description, it.qty, it.uom, it.plant]),
        headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: 0.18 },
        bodyStyles: { valign: "middle", textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.18, cellPadding: 2 },
        columnStyles: {
          0: { halign: "center", cellWidth: 23 },
          1: { halign: "center", cellWidth: 12 },
          2: { halign: "center", cellWidth: 25 },
          3: { halign: "left", cellWidth: 76 },
          4: { halign: "center", cellWidth: 10 },
          5: { halign: "center", cellWidth: 12 },
          6: { halign: "center", cellWidth: 34 }
        }
      });
      y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 4;
    }

    if (u.image) {
      // Tidak perlu doc.addPage lagi di sini karena sudah ditangani secara utuh di atas
      let adp = getAdaptiveSpace(doc, y, 40, 8, 25);
      y = adp.y;
      let histH = adp.imgH;

      await addImage(doc, u.image, M, y, 192, histH, "left");
      y += histH + 8;
    } else {
      y = checkPageBreak(doc, y, 10);
      doc.setFont("helvetica", "normal"); doc.setFontSize(6.5);
      doc.text("Tidak ada screenshot History PO.", M, y);
      y += 6;
    }
  }

  let pesertaFirstReq = 15;
  if (data.participantMode === "image") {
    pesertaFirstReq = 38;
  } else {
    pesertaFirstReq = Math.min(30, (data.participantsText || []).length * 6);
  }

  y = checkPageBreak(doc, y, 6 + pesertaFirstReq);
  y = sectionTitle(doc, "3. PESERTA", y);

  if (data.participantMode === "image") {
    for (let i = 0; i < data.participantsImage.length; i++) {
      let p = data.participantsImage[i];

      if (p.image) {
        let extraH = p.notes ? 10 : 5;
        let adp = getAdaptiveSpace(doc, y, 27, extraH, 15);
        y = adp.y;
        let imgH = adp.imgH;

        await addImage(doc, p.image, M, y, 65, imgH, "left");
        if (p.notes) {
          doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
          doc.text(p.notes, M + 68, y + (imgH / 2) + 2);
        }
        y += imgH + 5;
      } else {
        y = checkPageBreak(doc, y, 10);
        doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
        doc.text(`${i + 1}. (Tidak ada gambar) ${p.notes}`, M, y);
        y += 7;
      }
    }
  } else {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
    for (let i = 0; i < data.participantsText.length; i++) {
      let p = data.participantsText[i];
      let pName = p.name ? p.name.trim() : "";
      let fullNote = pName;
      if (p.notes) fullNote += ` ${p.notes}`;

      y = checkPageBreak(doc, y, 7);
      doc.text(`${i + 1}. ${fullNote}`, M, y);
      y += 7;
    }
  }
  y += 4;

  // ===== 4. REKAP HARGA =====
  let isRepeatOrder = data.procurementType === "repeat";

  if (!isRepeatOrder) {
    doc.addPage('a4', 'landscape');
    y = 16;
  } else {
    y = checkPageBreak(doc, y, 50);
  }

  y = sectionTitle(doc, "4. REKAP HARGA", y);

  let vCount = data.vendors.length;
  let maxVendorsPerTable = isRepeatOrder ? 2 : 4;

  let chunks = [];
  for (let c = 0; c < data.vendors.length; c += maxVendorsPerTable) {
    chunks.push({ list: data.vendors.slice(c, c + maxVendorsPerTable), start: c });
  }
  if (chunks.length === 0) chunks.push({ list: [""], start: 0 });

  chunks.forEach((chunk, chunkIdx) => {
    let estTableHeight = 25 + (data.items.length * 8);
    if (!isRepeatOrder) {
      y = checkPageBreakLandscape(doc, y, estTableHeight);
    } else {
      y = checkPageBreak(doc, y, estTableHeight);
    }

    let rekapHeadRow1 = [
      { content: "NO PR", rowSpan: 2 },
      { content: "ITEM", rowSpan: 2 },
      { content: "MATERIAL", rowSpan: 2 },
      { content: "DESKRIPSI", rowSpan: 2 },
      { content: "QTY", rowSpan: 2 },
      { content: "UOM", rowSpan: 2 },
      { content: "VALUATION PRICE/\nNILAI PR", rowSpan: 2 },
      { content: "LAST PO\n(jika ada)", colSpan: 3 }
    ];

    chunk.list.forEach((v, localIdx) => {
      let vIdx = chunk.start + localIdx;
      rekapHeadRow1.push({ content: v || `V${vIdx + 1}`, colSpan: 2 });
    });

    let rekapHeadRow2 = [
      { content: "SATUAN" }, { content: "TANGGAL" }, { content: "VENDOR" }
    ];
    chunk.list.forEach(() => {
      rekapHeadRow2.push({ content: "SATUAN" }, { content: "TOTAL" });
    });

    const rekapHead = [rekapHeadRow1, rekapHeadRow2];
    const rekapBody = [];

    data.items.forEach((it, i) => {
      let winnerInfo = getWinner(it, data.vendors);

      let row = [
        { content: it.noPr, styles: { halign: 'center' } },
        { content: it.item, styles: { halign: 'center' } },
        { content: it.material, styles: { halign: 'center' } },
        { content: it.description, styles: { halign: 'left' } },
        { content: it.qty, styles: { halign: 'center' } },
        { content: it.uom, styles: { halign: 'center' } },
        { content: idr(num(it.valuationPrice)), styles: { halign: 'center' } }
      ];

      if (it.hasLastPO) {
        row.push(
          { content: idr(num(it.lastPOSatuan)), styles: { halign: 'center' } },
          { content: formatDate(it.lastPOTanggal), styles: { halign: 'center' } },
          { content: it.lastPOVendor, styles: { halign: 'center' } }
        );
      } else {
        let emptyPoText = it.lastPONote ? it.lastPONote : "tidak ada history po";
        row.push({ content: emptyPoText, colSpan: 3, styles: { halign: 'center', fontStyle: 'italic' } });
      }

      chunk.list.forEach((v, localIdx) => {
        let vIdx = chunk.start + localIdx;
        let p = num(it.prices[vIdx]);
        let isWinner = (vIdx === winnerInfo.index && p > 0);

        let bgPrice = isWinner ? [220, 252, 231] : [255, 255, 255];

        row.push(
          { content: p ? idr(p) : "-", styles: { halign: 'center', fillColor: bgPrice, fontStyle: isWinner ? 'bold' : 'normal' } },
          { content: p ? idr(num(it.qty) * p) : "-", styles: { halign: 'center', fillColor: bgPrice, fontStyle: isWinner ? 'bold' : 'normal' } }
        );
      });

      if (!isRepeatOrder && chunk.list.length < maxVendorsPerTable) {
        let padCount = maxVendorsPerTable - chunk.list.length;
        for (let pad = 0; pad < padCount; pad++) {
          row.push(
            { content: "-", styles: { halign: 'center' } },
            { content: "-", styles: { halign: 'center' } }
          );
        }
      }

      rekapBody.push(row);
    });

    let rekapFontSize = 7.5;
    let rekapHeadFontSize = 8.0;

    let optRekap = tableOptionsRekap(rekapFontSize);
    optRekap.margin = { left: 9, right: 9, bottom: 20 };

    doc.autoTable({
      ...optRekap,
      startY: y,
      head: rekapHead,
      body: rekapBody,
      headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, fontSize: rekapHeadFontSize },
      bodyStyles: { valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, textColor: [0, 0, 0], minCellHeight: 8, fontSize: rekapFontSize },
    });

    y = doc.lastAutoTable.finalY + 10;
  });

  if (!isRepeatOrder) {
    doc.addPage('a4', 'portrait');
    y = 16;
  }


  // ===== 5. KESIMPULAN =====
  let neededKesimpulan = 40; 
  y = checkPageBreak(doc, y, neededKesimpulan); // Memastikan Judul & Tabel KESIMPULAN tidak terpisah
  y = sectionTitle(doc, "5. KESIMPULAN", y);

  const kesimpulanHead = [
    [
      { content: "NO PR", rowSpan: 2 }, { content: "ITEM", rowSpan: 2 }, { content: "MATERIAL", rowSpan: 2 }, { content: "DESKRIPSI", rowSpan: 2 },
      { content: "QTY", rowSpan: 2 }, { content: "UOM", rowSpan: 2 }, { content: "PEMENANG", colSpan: 4 }, { content: "POTENSI SAVING", colSpan: 3 }
    ],
    [
      { content: "NAMA VENDOR" }, { content: "SATUAN" }, { content: "TOTAL (EXCL.\nTAX)" }, { content: "TOTAL (INCL.\nTAX)" },
      { content: "SATUAN (Rp.)" }, { content: "TOTAL (Rp.)" }, { content: "%" }
    ]
  ];

  const kesimpulanBody = data.items.map(it => {
    const q = num(it.qty), valuation = num(it.valuationPrice);
    const winner = getWinner(it, data.vendors);
    const unit = winner.price;
    const totalExcl = q * unit, totalIncl = totalExcl + (totalExcl * data.tax / 100);
    const savingUnit = valuation - unit;
    const savingTotal = savingUnit * q, prValue = q * valuation;

    const pct = prValue ? ((savingTotal / prValue) * 100).toFixed(2).replace('.', ',') + "%" : "0,00%";
    const displayName = unit > 0 ? winner.name : "-";

    return [
      { content: it.noPr, styles: { halign: 'center' } },
      { content: it.item, styles: { halign: 'center' } },
      { content: it.material, styles: { halign: 'center' } },
      { content: it.description, styles: { halign: 'left' } },
      { content: it.qty, styles: { halign: 'center' } },
      { content: it.uom, styles: { halign: 'center' } },
      { content: displayName, styles: { halign: 'center', fontStyle: 'bold' } },
      { content: unit > 0 ? idr(unit) : "-", styles: { halign: 'center' } },
      { content: unit > 0 ? idr(totalExcl) : "-", styles: { halign: 'center' } },
      { content: unit > 0 ? idr(totalIncl) : "-", styles: { halign: 'center' } },
      { content: unit > 0 ? idr(savingUnit) : "-", styles: { halign: 'center' } },
      { content: unit > 0 ? idr(savingTotal) : "-", styles: { halign: 'center' } },
      { content: pct, styles: { halign: 'center' } }
    ];
  });

  let kesimpulanFontSize = 7.5;
  let kesimpulanHeadFontSize = 8.0;

  doc.autoTable({
    ...tableOptions(kesimpulanFontSize),
    startY: y,
    head: kesimpulanHead,
    body: kesimpulanBody,
    headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, fontSize: kesimpulanHeadFontSize },
    bodyStyles: { valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, textColor: [0, 0, 0], minCellHeight: 8, fontSize: kesimpulanFontSize }
  });
  y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 8;


  // FUNGSI GLOBAL GAMBAR GRID (PADI) AGAR SELURUH UKURAN GAMBAR 100% IDENTIK
  const drawGrid = async (title, itemsArray, currentY) => {
    if (!itemsArray || itemsArray.length === 0) return currentY;

    const layout = getPadiGridLayout(itemsArray.length);
    let tmpY = currentY;

    if (title) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.text(title, M, tmpY);
        tmpY += 5;
    }

    for (let rowStart = 0; rowStart < itemsArray.length; rowStart += layout.columns) {
      const chunk = itemsArray.slice(rowStart, rowStart + layout.columns);
      const rowHasImage = chunk.some(item => item.image);

      let maxTextExtra = 0;
      for (const item of chunk) {
        const textH = estimatePadiTextHeight(doc, item, layout.textW);
        if (textH > maxTextExtra) maxTextExtra = textH;
      }

      let imgH = 0;
      if (rowHasImage) {
        // Karena kita sudah kalkulasi PageBreak di awal, kita tidak paksa auto-tambah halaman di sini
        imgH = layout.defaultImgH; 
      } 

      const rowY = tmpY;
      let actualMaxH = 0;

      for (let c = 0; c < chunk.length; c++) {
        const item = chunk[c];
        const cellX = M + (c * layout.cellW);
        let currY = rowY;

        if (item.image) {
          const imgRes = await addImage(
            doc,
            item.image,
            cellX,
            currY,
            layout.imageW,
            imgH,
            "left",
            "top"
          );
          currY += imgRes.h + 2;
        }

        doc.setFont("helvetica", "normal");
        doc.setFontSize(6.5);
        doc.setTextColor(0, 0, 0);

        if (item.date) {
          doc.text(`Tgl Screenshoot : ${formatDateLong(item.date)}`, cellX, currY + 3);
          currY += 4;
        }

        const finalLink = item.link ? item.link.trim() : "";
        if (finalLink.length > 0) {
          const lines = doc.splitTextToSize(finalLink, layout.textW);

          doc.text("Link PADI :", cellX, currY + 3);
          currY += 4;
          doc.text(lines, cellX, currY + 3);

          const urlToOpen = finalLink.startsWith("http") ? finalLink : "https://" + finalLink;
          doc.link(cellX, currY, layout.textW, Math.max(5, lines.length * 3), { url: urlToOpen });

          currY += (lines.length * 3) + 2;
        }

        const finalCellH = currY - rowY;
        if (finalCellH > actualMaxH) actualMaxH = finalCellH;
      }

      tmpY += actualMaxH + 5;
    }
    return tmpY;
  };


  let showTablePadi = data.items.length > 1;
  const firstPadiEntry = (data.padiDataList && data.padiDataList.length > 0) ? data.padiDataList[0] : null;

  if (firstPadiEntry) {
    y = checkPageBreak(doc, y, 35);
  } else {
    y = checkPageBreak(doc, y, 20);
  }

  y = sectionTitle(doc, "6. DATA PRODUK DAN LINK PADI", y);

  for (let i = 0; i < data.padiDataList.length; i++) {
    let u = data.padiDataList[i];
    
    // PERBAIKAN: Hitung Tinggi Tabel + Tinggi Gambar sekaligus!
    let estTableH = showTablePadi ? estimatePadiTableHeight(doc, u.itemsList, showTablePadi) + 4 : 0;
    
    let validPembanding = u.pembanding.filter(p => p.image || p.link || p.date);
    let validPemenang = [];
    if (u.pemenang && (u.pemenang.image || u.pemenang.link || u.pemenang.date)) validPemenang.push(u.pemenang);
    
    let estImageH = 0;
    if (data.procurementType === "repeat") {
       estImageH = estimatePadiGridHeight(doc, "", validPemenang);
    } else {
       if (validPembanding.length > 0) estImageH += estimatePadiGridHeight(doc, "VENDOR PEMBANDING:", validPembanding);
       if (validPemenang.length > 0) estImageH += estimatePadiGridHeight(doc, "VENDOR PEMENANG:", validPemenang);
    }
    
    // Cek Page Break untuk KEDUANYA (Tabel & Baris Pertama Gambar). 
    // +15 sebagai margin aman agar tidak pernah terpisah halamannya
    y = checkPageBreak(doc, y, estTableH + Math.min(estImageH, 50) + 15);

    if (showTablePadi) {
      doc.autoTable({
        ...tableOptions(8.5),
        startY: y,
        head: [["NO PR", "ITEM", "MATERIAL", "DESKRIPSI", "QTY", "UOM", "PLANT"]],
        body: u.itemsList.map(it => [it.noPr, it.item, it.material, it.description, it.qty, it.uom, it.plant]),
        headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: 0.18 },
        bodyStyles: { valign: "middle", textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.18, cellPadding: 2 },
        columnStyles: {
          0: { halign: "center", cellWidth: 23 },
          1: { halign: "center", cellWidth: 12 },
          2: { halign: "center", cellWidth: 25 },
          3: { halign: "left", cellWidth: 76 },
          4: { halign: "center", cellWidth: 10 },
          5: { halign: "center", cellWidth: 12 },
          6: { halign: "center", cellWidth: 34 }
        }
      });
      y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 4;
    }

    if (data.procurementType === "repeat") {
      // Menggunakan Grid yang sama persis seperti Tidak Repeat agar ukurannya seragam
      if (validPemenang.length > 0) {
          y = await drawGrid("", validPemenang, y);
      }
    } else {
      if (validPembanding.length > 0) {
          y = await drawGrid("VENDOR PEMBANDING:", validPembanding, y);
      }
      if (validPemenang.length > 0) {
          y = await drawGrid("VENDOR PEMENANG:", validPemenang, y);
      }
    }
  }

  // Merender footer pada semua halaman menggunakan tracking orientasi
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    let isLandscape = pageOrientations[i - 1] === 'landscape';
    await drawFooterOnPage(doc, i, data, isLandscape);
  }

  return doc;
}

let previewTimer;
let lastBlobUrl = null;
async function updatePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    if ($("previewStatus")) $("previewStatus").textContent = "Memperbarui...";
    try {
      const doc = await buildPdf(getData());
      const pdfBlob = doc.output("blob");

      if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
      lastBlobUrl = URL.createObjectURL(pdfBlob);

      if ($("pdfPreview")) $("pdfPreview").src = lastBlobUrl + "#toolbar=0";
      if ($("previewStatus")) $("previewStatus").textContent = "";
    } catch (err) {
      console.error(err);
      if ($("previewStatus")) $("previewStatus").textContent = "Preview gagal: " + err.message;
    }
  }, 400);
}

function bindInputs() {
  if ($("repeatBtn")) $("repeatBtn").onclick = () => setProcurement("repeat");
  if ($("nonRepeatBtn")) $("nonRepeatBtn").onclick = () => setProcurement("non-repeat");
  if ($("addItemBtn")) {
    $("addItemBtn").onclick = () => {
      state.items.push(blankItem());
      renderRequisition(); renderHistoryPOs(); renderPadiData(); renderPriceRows(); sync();
    };
  }

  if ($("participantNameBtn")) $("participantNameBtn").onclick = () => setParticipantMode("name");
  if ($("participantImageBtn")) $("participantImageBtn").onclick = () => setParticipantMode("image");

  if ($("tax")) $("tax").addEventListener("input", (e) => { state.tax = num(e.target.value); sync(); });
  ["manager", "buyer"].forEach(id => {
    if ($(id)) $(id).addEventListener("input", (e) => { state[id] = e.target.value; sync(); });
  });

  if ($("customFileName")) {
    $("customFileName").addEventListener("input", (e) => {
      state.fileName = e.target.value;
      saveToLocal(); // Simpan ke local storage tiap kali ngetik
    });
  }

  if ($("resetBtn")) $("resetBtn").onclick = () => {
    if (confirm("Hapus semua data dan gambar?")) {
      localStorage.removeItem("padiProcurementState");
      location.reload();
    }
  };

  if ($("previewBtn")) {
    $("previewBtn").onclick = () => {
      showErrors([]);
      sync();

      if ($("mainLayout")) $("mainLayout").classList.remove("mode-input");
      if ($("previewColumn")) $("previewColumn").style.display = "flex";

      updatePreview();

      setTimeout(() => {
        if ($("previewColumn")) $("previewColumn").scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
    };
  }

  if ($("closePreviewBtn")) {
    $("closePreviewBtn").onclick = () => {
      if ($("previewColumn")) $("previewColumn").style.display = "none";
      if ($("mainLayout")) $("mainLayout").classList.add("mode-input");
    };
  }

  if ($("downloadBtn")) {
    $("downloadBtn").onclick = async () => {
      const e = validate(); showErrors(e); if (e.length) return;
      const doc = await buildPdf(getData());

      let defaultFileName = (state.items.length > 0 && state.items[0].noPr) ? state.items[0].noPr : "dokumen";
      // PERBAIKAN: Menggunakan nama custom jika diisi
      let finalFileName = state.fileName && state.fileName.trim() !== "" ? state.fileName.trim() : `Pengadaan_PADI_UMKM_${defaultFileName}`;
      if (!finalFileName.toLowerCase().endsWith(".pdf")) finalFileName += ".pdf";

      doc.save(finalFileName);
    };
  }

  const actionsDiv = document.querySelector('.actions');
  if (actionsDiv) {
    if (!$("exportJsonBtn")) {
      const btnExport = document.createElement("button");
      btnExport.id = "exportJsonBtn";
      btnExport.type = "button";
      btnExport.className = "secondary";
      btnExport.textContent = "EXPORT JSON";
      btnExport.onclick = exportJSON;
      actionsDiv.insertBefore(btnExport, $("previewBtn"));
    }
    if (!$("importJsonBtn")) {
      const btnImport = document.createElement("button");
      btnImport.id = "importJsonBtn";
      btnImport.type = "button";
      btnImport.className = "secondary";
      btnImport.textContent = "IMPORT JSON";
      btnImport.onclick = () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json";
        input.onchange = e => {
          if (e.target.files.length) importJSON(e.target.files[0]);
        };
        input.click();
      };
      actionsDiv.insertBefore(btnImport, $("previewBtn"));
    }
  }
}

// Inisialisasi Aplikasi
renderSteps();
bindInputs();

if (loadFromLocal()) {
  fullRender();
} else {
  setProcurement("repeat");
  renderUploads();
  renderRequisition();
  renderPriceRows();
  sync();
}