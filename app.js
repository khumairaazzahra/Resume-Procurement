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
      prices: [""], manualWinnerIdx: null
    }
  ],
  tax: 11,
  manager: "",
  buyer: "",
  buyerNote: "",
  fileName: ""
};

let activeUploadBoxId = null;

function blankItem() {
  return {
    noPr: "", item: "", material: "", description: "", qty: "", uom: "", plant: "",
    valuationPrice: "",
    hasLastPO: false, lastPONote: "", lastPOSatuan: "", lastPOTanggal: "", lastPOVendor: "",
    prices: state.vendors.map(() => ""), manualWinnerIdx: null
  };
}

const $ = id => document.getElementById(id);

const num = s => {
  let str = String(s ?? "");
  str = str.replace(/[.,]/g, "");
  return Number(str.replace(/[^\d-]/g, "")) || 0;
};
const idr = n => {
  return Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};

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
  let baseName = state.fileName && state.fileName.trim() !== "" ? state.fileName.trim() : firstPr;
  a.download = `Backup_PADI_${baseName}.json`;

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
      alert("Data berhasil diimpor!");
    } catch (err) {
      alert("Gagal mengimpor file: Format JSON tidak valid.");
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

  sortParticipantsText();
  renderParticipant();
  renderRequisition();
  renderHistoryPOs();
  syncVendorsFromParticipants();
  renderPriceRows();
  renderPadiData();
  renderUploads();
  sync();
}
// ===============================================================

function getUniquePOKeys() {
  const uniqueMap = {};

  state.items.forEach(it => {
    const noPr = (it.noPr || "").trim();
    const itemNo = (it.item || "").trim();
    const mat = (it.material || "").trim();

    // Setiap kombinasi No. PR + No. Item + No. Material menjadi kelompok tersendiri.
    const key = [noPr, itemNo, mat].join("|||");
    if (noPr === "" && itemNo === "" && mat === "") return;

    if (!uniqueMap[key]) {
      uniqueMap[key] = { key, noPr, item: itemNo, material: mat, itemsList: [] };
    }
    uniqueMap[key].itemsList.push(it);
  });

  const unique = Object.values(uniqueMap);
  if (unique.length === 0) {
    unique.push({
      key: "default",
      noPr: "-",
      item: "-",
      material: "-",
      itemsList: [state.items[0] || { noPr: "-", item: "-", material: "-", description: "-", qty: "-", uom: "-", plant: "-", prices: [] }]
    });
  }
  return unique;
}

function getWinner(it, vendors) {
  let min = Infinity;
  let wIdx = 0;
  let tiedIndices = [];

  (it.prices || []).forEach((p, idx) => {
    let val = num(p);
    if (val > 0) {
      if (val < min) {
        min = val;
        wIdx = idx;
        tiedIndices = [idx];
      } else if (val === min) {
        tiedIndices.push(idx);
      }
    }
  });

  const isTie = tiedIndices.length > 1;
  const hasManualWinner = isTie &&
    it.manualWinnerIdx !== undefined &&
    it.manualWinnerIdx !== null &&
    tiedIndices.includes(Number(it.manualWinnerIdx));

  if (hasManualWinner) {
    wIdx = Number(it.manualWinnerIdx);
  }

  const tiedNames = tiedIndices.map(i => (vendors[i] || "").trim() || `Vendor ${i + 1}`);

  return {
    index: wIdx,
    price: min === Infinity ? 0 : min,
    name: vendors[wIdx] || "",
    isTie,
    isResolved: !isTie || hasManualWinner,
    tiedNames,
    tiedIndices
  };
}

function getDisplayWinner(it, vendors, procurementType) {
  if (procurementType === "repeat") {
    const price = num((it.prices || [])[0]);
    return {
      index: 0,
      price,
      name: (vendors || [])[0] || "",
      isTie: false,
      isResolved: true,
      tiedNames: price > 0 ? [((vendors || [])[0] || "").trim() || "Vendor 1"] : [],
      tiedIndices: price > 0 ? [0] : []
    };
  }
  return getWinner(it, vendors);
}

// Menentukan vendor pemenang & daftar vendor pembanding per kelompok PR/Item/Material
// Hanya memasukkan vendor yang mengisi harga (> 0) pada kelompok tersebut
function getGroupVendorSlots(u, vendors, procurementType) {
  const safeVendors = vendors || [];
  if (procurementType === "repeat") {
    return {
      winner: {
        vendorIdx: 0,
        name: (safeVendors[0] || "").trim()
      },
      comparators: []
    };
  }

  // Hitung total harga per vendor pada item-item di kelompok PR/Material ini
  const activeIndices = [];
  const totalByVendor = {};

  safeVendors.forEach((v, vIdx) => {
    let sumPrice = 0;
    let hasPositive = false;
    (u.itemsList || []).forEach(it => {
      const p = num((it.prices || [])[vIdx]);
      if (p > 0) {
        hasPositive = true;
        sumPrice += p;
      }
    });
    if (hasPositive) {
      activeIndices.push(vIdx);
      totalByVendor[vIdx] = sumPrice;
    }
  });

  if (activeIndices.length === 0) {
    return {
      winner: { vendorIdx: -1, name: "" },
      comparators: []
    };
  }

  // Ambil pemenang dari item pertama yang memiliki harga > 0
  let winnerIdx = activeIndices[0];
  const firstPricedItem = (u.itemsList || []).find(it => (it.prices || []).some(p => num(p) > 0));
  if (firstPricedItem) {
    const w = getWinner(firstPricedItem, safeVendors);
    if (w.price > 0 && activeIndices.includes(w.index)) {
      winnerIdx = w.index;
    }
  } else {
    let minSum = Infinity;
    activeIndices.forEach(idx => {
      if (totalByVendor[idx] < minSum) {
        minSum = totalByVendor[idx];
        winnerIdx = idx;
      }
    });
  }

  const comparators = activeIndices
    .filter(idx => idx !== winnerIdx)
    .map(idx => ({
      vendorIdx: idx,
      name: (safeVendors[idx] || "").trim() || `Vendor ${idx + 1}`
    }));

  return {
    winner: {
      vendorIdx: winnerIdx,
      name: (safeVendors[winnerIdx] || "").trim() || `Vendor ${winnerIdx + 1}`
    },
    comparators
  };
}

// Sinkronkan state.padiData agar slot pembanding terkunci sesuai vendor aktif (> 0)
function syncPadiDataSlots() {
  if (!state.padiData) state.padiData = {};
  const uniquePOs = getUniquePOKeys();

  uniquePOs.forEach(u => {
    if (!state.padiData[u.key] || !state.padiData[u.key].pemenang) {
      state.padiData[u.key] = { pemenang: { link: "", image: null }, pembanding: [] };
    }
    const pd = state.padiData[u.key];
    if (!Array.isArray(pd.pembanding)) pd.pembanding = [];

    const slots = getGroupVendorSlots(u, state.vendors, state.procurementType);
    const oldList = [...pd.pembanding];

    pd.pembanding = slots.comparators.map((comp, idx) => {
      // Pertahankan gambar & link jika vendorIdx cocok, atau fallback ke urutan sebelumnya
      const matched = oldList.find(o => o && o.vendorIdx === comp.vendorIdx) || oldList[idx] || {};
      return {
        vendorIdx: comp.vendorIdx,
        vendorName: comp.name,
        link: matched.link || "",
        image: matched.image || null
      };
    });

    pd.pemenang.vendorIdx = slots.winner.vendorIdx;
    pd.pemenang.vendorName = slots.winner.name;
  });
}

// NAVIGASI SIDEBAR (KLIK UNTUK SCROLL + AUTO-HIGHLIGHT SAAT SCROLL)
function renderSteps() {
  const names = [
    "Requisition",
    "History PO",
    "Peserta",
    "Rekap Harga",
    "Kesimpulan",
    "Data Produk & Link",
    "Approval"
  ];

  $("steps").innerHTML = names.map((n, i) => `
    <button type="button" class="step ${i === 0 ? "active" : ""}" data-target="sec-${i + 1}">
      <span class="step-num">${i + 1}</span>
      <span>${n}</span>
    </button>
  `).join("");

  $("steps").querySelectorAll(".step").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.target;
      const targetEl = $(targetId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      setActiveStep(targetId);
    });
  });

  initScrollSpy();
}

function setActiveStep(sectionId) {
  if (!$("steps")) return;
  $("steps").querySelectorAll(".step").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.target === sectionId);
  });
}

function initScrollSpy() {
  const sections = Array.from(document.querySelectorAll("section.card[id^='sec-']"));
  if (!sections.length) return;

  const updateOnScroll = () => {
    const offset = 120;
    let currentId = sections[0].id;
    for (const sec of sections) {
      const rect = sec.getBoundingClientRect();
      if (rect.top <= offset) {
        currentId = sec.id;
      }
    }
    setActiveStep(currentId);
  };

  window.addEventListener("scroll", updateOnScroll, { passive: true });
  updateOnScroll();
}

// INJEKSI UI CATATAN AGAR PERMANEN
function initExtraUI() {
  let kesimpulanCard = $("conclusionTable") ? $("conclusionTable").closest(".card") : null;
  let oldBuyerNote = document.getElementById("buyerNoteContainer");

  if (oldBuyerNote && kesimpulanCard && oldBuyerNote.parentElement === kesimpulanCard) {
    oldBuyerNote.remove();
  }

  let rekapCard = $("priceRows").closest(".card");
  if (rekapCard) {
    if (!document.getElementById("autoNoteBox")) {
      let autoNoteDiv = document.createElement("div");
      autoNoteDiv.id = "autoNoteBox";
      rekapCard.appendChild(autoNoteDiv);
    }

    if (!document.getElementById("buyerNoteContainer")) {
      let noteContainer = document.createElement("div");
      noteContainer.id = "buyerNoteContainer";
      noteContainer.className = "top-gap";
      noteContainer.innerHTML = `
        <div style="background: var(--primary-soft); padding: 16px; border: 1px solid var(--line); border-radius: 6px; margin-top: 12px;">
          <label style="font-size: 13px; font-weight: 700; color: var(--ink); display: block; margin-bottom: 8px;">📝 Catatan Tambahan (Opsional):</label>
          <textarea id="buyerNoteInput" rows="3" placeholder="Tambahkan informasi, pertimbangan, atau keterangan lainnya di sini (Akan otomatis dicetak dalam bentuk list / poin-poin)..." style="width: 100%; border: 1px solid var(--line); border-radius: 4px; padding: 10px 14px; font-family: inherit; font-size: 12px; resize: vertical;"></textarea>
        </div>
      `;
      rekapCard.appendChild(noteContainer);

      document.getElementById("buyerNoteInput").addEventListener("input", (e) => {
        state.buyerNote = e.target.value;
        saveToLocal();
      });
    }
  }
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
    // Pada mode upload gambar, jumlah peserta tidak menentukan jumlah kolom vendor.
    // Vendor dikelola manual dari bagian Rekap Harga.
    if (!Array.isArray(state.vendors) || state.vendors.length === 0) {
      state.vendors = [""];
    }
    state.items.forEach(it => {
      if (!Array.isArray(it.prices)) it.prices = [];
      while (it.prices.length < state.vendors.length) it.prices.push("");
      if (it.prices.length > state.vendors.length) it.prices.length = state.vendors.length;
    });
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

  // Sinkronkan Vendor LAST PO otomatis dari Peserta pada mode Repeat Order
  if (state.procurementType === "repeat") {
    const repeatVendor = state.participantMode === "name"
      ? (state.participantsText[0]?.name || "")
      : (state.vendors[0] || "");
    let poVendorChanged = false;
    state.items.forEach(it => {
      it.hasLastPO = true;
      if (it.lastPOVendor !== repeatVendor) {
        it.lastPOVendor = repeatVendor;
        poVendorChanged = true;
      }
    });
    if (poVendorChanged) renderPriceRows();
  }

  renderPadiData();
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
  sortParticipantsText();

  renderParticipant();
  renderRequisition();
  renderHistoryPOs();

  syncVendorsFromParticipants();

  renderPriceRows();
  renderPadiData();
  sync();
}

function setParticipantMode(mode) {
  state.participantMode = mode;
  $("participantNameBtn").classList.toggle("active", mode === "name");
  $("participantImageBtn").classList.toggle("active", mode === "image");
  renderParticipant();
  syncVendorsFromParticipants();
  renderPriceRows();
  renderPadiData();
  sync();
}

function getParticipantStatusOrder(notes) {
  const n = String(notes || "").trim();
  if (n === "(Menawarkan)") return 1;
  if (n === "(Menawarkan tetapi tidak sesuai)") return 2;
  if (n === "(Tidak Menawarkan)") return 3;
  return 4;
}

function sortParticipantsText() {
  if (state.procurementType === "repeat") return;
  state.participantsText.sort(
    (a, b) => getParticipantStatusOrder(a.notes) - getParticipantStatusOrder(b.notes)
  );
}

window.addParticipantText = function () {
  const newItem = {
    _id: "pt_" + Date.now() + "_" + Math.random(),
    name: "",
    notes: state.procurementType === "repeat" ? "(REPEAT ORDER)" : "(Menawarkan)"
  };
  state.participantsText.push(newItem);
  sortParticipantsText();
  renderParticipant();
  syncVendorsFromParticipants();
  renderPadiData();
  sync();

  const newIdx = state.participantsText.indexOf(newItem);
  const inputEl = $("participantArea")?.querySelector(`input[data-pt-idx="${newIdx}"][data-pt-field="name"]`);
  if (inputEl) inputEl.focus();
};

window.removeParticipantText = function (idx) {
  state.participantsText.splice(idx, 1);
  renderParticipant();
  syncVendorsFromParticipants();
  renderPadiData();
  sync();
};

window.addParticipantImage = function () {
  state.participantsImage.push({ name: "", image: null, notes: "" });
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
};

window.removeParticipantImage = function (idx) {
  state.participantsImage.splice(idx, 1);
  renderParticipant();
  syncVendorsFromParticipants();
  sync();
};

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
          <option value="(Menawarkan tetapi tidak sesuai)" ${p.notes === '(Menawarkan tetapi tidak sesuai)' ? 'selected' : ''}>(Menawarkan tetapi tidak sesuai)</option>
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
      const eventName = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(eventName, (e) => {
        let idx = Number(e.target.dataset.ptIdx);
        let field = e.target.dataset.ptField;
        state.participantsText[idx][field] = e.target.value;
        if (field === "notes") {
          sortParticipantsText();
          renderParticipant();
        }
        syncVendorsFromParticipants();
        renderPadiData();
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
  if (data) return `<div class="image-preview paste-target" id="${id}" tabindex="0" title="Klik area ini lalu tekan CTRL+V untuk mengganti gambar"><img src="${data}" alt="${esc(label)}"><div><small>Klik area ini lalu CTRL+V untuk mengganti gambar</small></div><button class="remove-image" type="button" onclick="removeImage('${id}')">Hapus</button></div>`;

  return `<div class="upload paste-target" id="${id}" tabindex="0" title="Klik area ini lalu tekan CTRL+V untuk Paste gambar">
             <div class="paste-area">
                 <b style="font-size: 13px;">KLIK LALU CTRL+V DI SINI</b>
                 <small>${label}</small>
             </div>
             <label class="upload-btn" title="Pilih gambar dari penyimpanan laptop">
                 Pilih File Laptop
                 <input type="file" accept="image/jpeg,image/png,image/webp">
             </label>
          </div>`;
}

function processImageFile(file, callback) {
  if (file.size > 10 * 1024 * 1024) { showError("Ukuran file maksimal 10 MB."); return; }
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) { showError("Format gambar tidak didukung."); return; }

  const r = new FileReader();
  r.onload = (e) => {
    const original = e.target.result;
    if (file.type === "image/jpeg" || (file.type === "image/png" && file.size <= 3 * 1024 * 1024)) {
      callback(original);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0);
        callback(file.type === "image/png" ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.98));
      } catch (err) {
        callback(original);
      }
    };
    img.onerror = () => callback(original);
    img.src = original;
  };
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

  el.addEventListener("click", () => {
    activeUploadBoxId = containerId;
    if (document.activeElement !== el) el.focus();
  });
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
  const clipboard = e.clipboardData || (e.originalEvent && e.originalEvent.clipboardData);
  const items = clipboard && clipboard.items;
  if (!items) return;
  let imageFile = null;

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (item.kind === "file" && item.type && item.type.startsWith("image/")) {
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
                <td style="text-align:center;">${idr(num(it.qty))}</td>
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

// Render bagian 6 (Data Produk & Link PaDi):
// - Vendor pembanding terkunci otomatis per PR/Item/Material (hanya vendor dengan harga > 0 di Rekap Harga)
// - Pembanding disusun ke samping maks 3 kolom, turun ke bawah jika > 3
// - Nama vendor pembanding dan pemenang diambil otomatis dari Rekap Harga
function renderPadiData() {
  syncPadiDataSlots();
  let uniquePOs = getUniquePOKeys();

  $("padiUpload").innerHTML = uniquePOs.map((u, i) => {
    let pd = state.padiData[u.key];
    let showTable = state.items.length > 1;
    const winnerName = (pd.pemenang && pd.pemenang.vendorName) ? pd.pemenang.vendorName.trim() : "";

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
                  <td style="text-align:center;">${idr(num(it.qty))}</td>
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
        ${winnerName ? `<div style="font-weight:700; font-size:11.5px; color:var(--ink); margin-bottom:8px;">VENDOR: ${esc(winnerName)}</div>` : ""}
        <div class="grid" style="grid-template-columns: 1fr; margin-bottom:12px;">
          <label>Link / URL Referensi
            <input type="text" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="link" value="${esc(pd.pemenang.link)}" placeholder="https://padiumkm.id/product/...">
          </label>
        </div>
        <div id="padi_upload_container_${i}_pemenang">
          ${uploadMarkup(`padiPO_${i}_pemenang`, "SCREENSHOT PADI (Klik lalu CTRL+V)", pd.pemenang.image)}
        </div>
      `;
    } else {
      html += `
        <div style="margin-top:8px;">
          <div style="font-weight:700; font-size:11px; color:var(--muted);">VENDOR PEMBANDING (${pd.pembanding.length})</div>
        </div>

        ${pd.pembanding.length > 0 ? `
          <div class="pembanding-grid">
            ${pd.pembanding.map((pmb, idx) => `
              <div class="pembanding-card">
                <div style="margin-bottom:8px;">
                  <div style="font-size:10px; font-weight:600; color:var(--muted);">Pembanding ${idx + 1}</div>
                  <div style="font-size:12px; font-weight:700; color:var(--ink); margin-top:2px;">${esc(pmb.vendorName || "-")}</div>
                </div>
                <div style="margin-bottom:8px;">
                  <label>Link / URL Referensi
                    <input type="text" data-padi-key="${u.key}" data-padi-type="pembanding" data-padi-idx="${idx}" data-padi-field="link" value="${esc(pmb.link)}" placeholder="https://padiumkm.id/product/...">
                  </label>
                </div>
                <div id="padi_upload_container_${i}_pembanding_${idx}">
                  ${uploadMarkup(`padiPO_${i}_pembanding_${idx}`, "SCREENSHOT PEMBANDING (Klik lalu CTRL+V)", pmb.image)}
                </div>
              </div>
            `).join("")}
          </div>
        ` : `
          <div style="font-size:11px; color:var(--muted); margin-top:6px; font-style:italic;">
            Belum ada vendor pembanding (isi harga lebih dari 1 vendor pada Rekap Harga untuk memunculkan vendor pembanding).
          </div>
        `}

        <div style="margin-top:18px; padding-top:12px; border-top:1px dashed var(--line);">
          <div style="font-weight:700; font-size:11px; color:var(--ink);">VENDOR PEMENANG</div>
          <div style="font-weight:700; font-size:12.5px; color:var(--ink); margin-top:2px;">${esc(winnerName || "-")}</div>
        </div>
        <div class="grid" style="grid-template-columns: 1fr; margin-bottom:12px; margin-top:8px;">
          <label>Link / URL Referensi
            <input type="text" data-padi-key="${u.key}" data-padi-type="pemenang" data-padi-field="link" value="${esc(pd.pemenang.link)}" placeholder="https://padiumkm.id/product/...">
          </label>
        </div>
        <div id="padi_upload_container_${i}_pemenang">
          ${uploadMarkup(`padiPO_${i}_pemenang`, "SCREENSHOT PEMENANG (Klik lalu CTRL+V)", pd.pemenang.image)}
        </div>
      `;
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
      bindUpload(`padiPO_${i}_pembanding_${idx}`, d => { state.padiData[u.key].pembanding[idx].image = d; renderPadiData(); sync(); });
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
              <td><input style="width:100%; border:none; background:transparent; text-align:center;" data-item="${i}" data-key="qty" value="${it.qty ? idr(num(it.qty)) : ""}" inputmode="text" placeholder="Qty"></td>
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

      if (k === "qty") {
        state.items[i][k] = el.value.replace(/[^\d-]/g, "");
      } else {
        state.items[i][k] = el.value;
      }

      renderHistoryPOs();
      renderPadiData();
      renderPriceRows();
      sync();
      updatePriceUI();
    });

    el.addEventListener("blur", () => {
      const i = Number(el.dataset.item), k = el.dataset.key;
      if (k === "qty") {
        el.value = state.items[i][k] ? idr(num(state.items[i][k])) : "";
      }
    });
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

function updatePriceUI() {
  state.items.forEach((it, i) => {
    let winnerInfo = getDisplayWinner(it, state.vendors, state.procurementType);
    let valPrice = num(it.valuationPrice);

    state.vendors.forEach((v, vIdx) => {
      let p = num(it.prices[vIdx]);
      let total = num(it.qty) * p;
      let isWinner = (vIdx === winnerInfo.index && p > 0);

      let inputEl = document.querySelector(`input[data-price-vendor="${i}-${vIdx}"]`);
      if (inputEl) {
        let tdInput = inputEl.parentElement;
        let tdTotal = tdInput.nextElementSibling;

        if (isWinner) {
          let color = p > valPrice ? "#fef08a" : "#bbf7d0";
          tdInput.style.background = color;
          tdTotal.style.background = color;
          tdInput.style.fontWeight = "700";
          tdTotal.style.fontWeight = "700";
        } else {
          tdInput.style.background = "";
          tdTotal.style.background = "";
          tdInput.style.fontWeight = "inherit";
          tdTotal.style.fontWeight = "inherit";
        }
        tdTotal.innerText = p > 0 ? idr(total) : "";
      }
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

  let isRepeat = state.procurementType === "repeat";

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
    `;
  }).join("");

  let vendorSubHeaders = state.vendors.map(() => `
    <th style="text-align:center; min-width:90px;">SATUAN</th>
    <th style="text-align:center; min-width:100px;">TOTAL</th>
  `).join("");

  let tbody = state.items.map((it, i) => {
    if (isRepeat) {
      it.hasLastPO = true;
      it.lastPOVendor = state.participantMode === "name"
        ? (state.participantsText[0]?.name || "")
        : (state.vendors[0] || "");
    }

    let lastPOHtml = "";
    if (it.hasLastPO) {
      let lastPOVendorAttr = isRepeat
        ? `readonly style="width:100%; border:none; background:transparent; text-align:center; color:var(--ink); font-weight:600; outline:none;" title="Diambil otomatis dari bagian Peserta" placeholder="Otomatis dari Peserta"`
        : `style="width:100%; border:none; background:transparent; text-align:center;" placeholder="Vendor"`;

      lastPOHtml = `
         <td style="min-width:100px;"><input type="text" data-price="${i}" data-key="lastPOSatuan" value="${it.lastPOSatuan ? idr(num(it.lastPOSatuan)) : ""}" style="width:100%; border:none; background:transparent; text-align:center;" placeholder="Satuan"></td>
         <td style="min-width:130px;"><input type="date" data-price="${i}" data-key="lastPOTanggal" value="${esc(it.lastPOTanggal)}" style="width:100%; border:none; background:transparent; text-align:center;"></td>
         <td style="min-width:140px;"><input type="text" data-price="${i}" data-key="lastPOVendor" value="${esc(it.lastPOVendor)}" ${lastPOVendorAttr}></td>
       `;
    } else {
      lastPOHtml = `
         <td colspan="3" style="min-width:270px;"><input type="text" data-price="${i}" data-key="lastPONote" value="${esc(it.lastPONote)}" style="width:100%; border:none; background:transparent; text-align:center; font-style:italic;" placeholder="Cth: Tidak ada history PO"></td>
       `;
    }

    let winnerInfo = getDisplayWinner(it, state.vendors, state.procurementType);
    let valPrice = num(it.valuationPrice);

    let vendorCells = state.vendors.map((v, vIdx) => {
      let price = num(it.prices[vIdx]);
      let total = num(it.qty) * price;
      let isWinner = (vIdx === winnerInfo.index && price > 0);
      let bg = "";

      if (isWinner) {
        bg = price > valPrice ? "background:#fef08a; font-weight:700;" : "background:#bbf7d0; font-weight:700;";
      }

      return `
         <td style="${bg}"><input type="text" data-price-vendor="${i}-${vIdx}" value="${price ? idr(price) : ""}" style="width:100%; border:none; background:transparent; text-align:center; font-weight:inherit;" placeholder="0"></td>
         <td style="text-align:center; ${bg}">${price ? idr(total) : ""}</td>
       `;
    }).join("");

    // Jika beberapa vendor memiliki harga terendah yang sama, buyer dapat memilih pemenang.
    const winnerOptions = winnerInfo.tiedIndices || [];
    const winnerControlHtml = winnerInfo.isTie
      ? `<div style="min-width:175px;">
          <select data-manual-winner="${i}" aria-label="Pilih vendor pemenang untuk baris ${i + 1}" style="width:100%; padding:6px; border:1px solid ${winnerInfo.isResolved ? "#86efac" : "#f87171"}; border-radius:5px; background:var(--surface); color:var(--ink); font-size:11px;">
            <option value="" disabled ${!winnerInfo.isResolved ? "selected" : ""}>Pilih vendor pemenang</option>
            ${winnerOptions.map(idx => `<option value="${idx}" ${winnerInfo.isResolved && idx === winnerInfo.index ? "selected" : ""}>${esc((state.vendors[idx] || "").trim() || `Vendor ${idx + 1}`)}</option>`).join("")}
          </select>
          <small style="display:block; margin-top:4px; color:${winnerInfo.isResolved ? "#15803d" : "#b91c1c"}; font-size:10px;">${winnerInfo.isResolved ? "Pemenang telah dipilih" : "Wajib pilih salah satu vendor"}</small>
        </div>`
      : `<span style="font-size:11px; color:var(--muted);">${winnerInfo.price > 0 ? esc((winnerInfo.name || "").trim() || `Vendor ${winnerInfo.index + 1}`) : "-"}</span>`;

    let statusLastPOHtml = isRepeat ? "" : `
    <td style="text-align:center; vertical-align:middle; min-width:80px;">
       <label style="cursor:pointer; font-weight:600; font-size:11px; display:flex; align-items:center; justify-content:center; gap:5px;"><input type="checkbox" data-po-toggle="${i}" ${it.hasLastPO ? "checked" : ""} style="width:14px; height:14px; margin:0; cursor:pointer;"> Ada</label>
    </td>
    `;

    return `
      <tr>
        <td style="text-align:center;">${esc(it.noPr)}</td>
        <td style="text-align:center;">${esc(it.item)}</td>
        <td style="text-align:center;">${esc(it.material)}</td>
        <td>${esc(it.description)}</td>
        <td style="text-align:center;">${idr(num(it.qty))}</td>
        <td style="text-align:center;">${esc(it.uom)}</td>
        <td style="min-width:130px;"><input type="text" data-price="${i}" data-key="valuationPrice" value="${it.valuationPrice ? idr(num(it.valuationPrice)) : ""}" style="width:100%; border:none; background:transparent; text-align:center;" placeholder="0"></td>

        ${statusLastPOHtml}
        ${lastPOHtml}
        ${vendorCells}
        <td style="text-align:center; min-width:150px;">${winnerControlHtml}</td>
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
            ${isRepeat ? "" : `<th rowspan="2" style="text-align:center; min-width:90px;">STATUS<br>LAST PO</th>`}
            <th colspan="3" style="text-align:center;" title="Ketik manual atau gunakan kalender">LAST PO<br>(jika ada)<br><span style="font-size:9px; font-weight:normal; text-transform:none;">(Tanggal: Ketik/Kalender)</span></th>
            ${vendorHeaders}
            <th rowspan="2" style="text-align:center; min-width:170px;">PEMENANG</th>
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
    ${(!isRepeat && state.participantMode === "image") ? `
      <div style="display:flex; justify-content:flex-end; margin-top:10px;">
        <button type="button" class="small-btn" id="addManualVendorBtn">＋ TAMBAH KOLOM VENDOR</button>
      </div>
      <div style="font-size:10.5px; color:var(--muted); margin-top:6px;">
        Nama vendor diisi langsung pada bagian atas setiap kolom Rekap Harga. Penambahan vendor tidak mengubah jumlah gambar peserta.
      </div>
    ` : ""}
  `;

  const container2 = $("priceRows");

  const addManualVendorBtn = $("addManualVendorBtn");
  if (addManualVendorBtn) {
    addManualVendorBtn.addEventListener("click", () => {
      state.vendors.push("");
      state.items.forEach(it => {
        if (!Array.isArray(it.prices)) it.prices = [];
        it.prices.push("");
      });
      renderPriceRows();
      renderPadiData();
      sync();
      const newVendorInput = $("priceRows")?.querySelector(`input[data-vendor-name="${state.vendors.length - 1}"]`);
      if (newVendorInput) newVendorInput.focus();
    });
  }

  const newScrollEl = container2.querySelector(".table-scroll");
  if (newScrollEl) newScrollEl.scrollLeft = scrollPos;

  container2.querySelectorAll("[data-vendor-name]").forEach(el => {
    el.addEventListener("input", () => {
      const vIdx = Number(el.dataset.vendorName);
      state.vendors[vIdx] = el.value;

      if (state.procurementType === "repeat" && vIdx === 0) {
        state.items.forEach((it, idx) => {
          it.lastPOVendor = el.value;
          const poVendorInput = container2.querySelector(`input[data-price="${idx}"][data-key="lastPOVendor"]`);
          if (poVendorInput) poVendorInput.value = el.value;
        });
      }

      renderPadiData();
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
        state.items[i][k] = el.value.replace(/[^\d-]/g, "");
      } else {
        state.items[i][k] = el.value;
      }
      sync();
      updatePriceUI();
    });
    el.addEventListener("blur", () => {
      let i = Number(el.dataset.price), k = el.dataset.key;
      if (k === "valuationPrice" || k === "lastPOSatuan") {
        el.value = state.items[i][k] ? idr(num(state.items[i][k])) : "";
      }
    });
  });

  container2.querySelectorAll("[data-price-vendor]").forEach(el => {
    el.addEventListener("input", () => {
      let [i, vIdx] = el.dataset.priceVendor.split("-");
      state.items[i].prices[vIdx] = el.value.replace(/[^\d-]/g, "");
      renderPadiData();
      sync();
      updatePriceUI();
    });
    el.addEventListener("blur", () => {
      let [i, vIdx] = el.dataset.priceVendor.split("-");
      let p = state.items[i].prices[vIdx];
      el.value = p ? idr(p) : "";
      // Perbarui opsi pemenang setelah perubahan harga selesai diketik.
      renderPriceRows();
      renderPadiData();
      sync();
    });
  });

  container2.querySelectorAll("[data-manual-winner]").forEach(el => {
    el.addEventListener("change", () => {
      const itemIndex = Number(el.dataset.manualWinner);
      if (el.value === "") return;
      const selectedVendor = Number(el.value);
      const winner = getWinner(state.items[itemIndex], state.vendors);
      if (winner.tiedIndices.includes(selectedVendor)) {
        state.items[itemIndex].manualWinnerIdx = selectedVendor;
      }
      renderPriceRows();
      renderPadiData();
      sync();
    });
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

    let tieBlocksHtml = "";
    let hasTie = false;
    let hasUnresolvedTie = false;

    const rows = state.items.map((it, i) => {
      const q = num(it.qty), valuation = num(it.valuationPrice);
      const winner = getDisplayWinner(it, state.vendors, state.procurementType);
      const unit = winner.price;
      const totalExcl = q * unit, totalIncl = totalExcl + (totalExcl * tax / 100);
      const savingUnit = valuation - unit;
      const savingTotal = savingUnit * q, prValue = q * valuation;

      if (winner.isTie && winner.tiedIndices.length > 1) {
        hasTie = true;
        if (!winner.isResolved) hasUnresolvedTie = true;

        const itemCode = String(it.item || "").trim();
        const noPrCode = String(it.noPr || "").trim();
        const matCode = String(it.material || "").trim();
        const rowLabel = itemCode
          ? `Baris ${i + 1} — Item ${esc(itemCode)}`
          : (noPrCode || matCode
            ? `Baris ${i + 1} — ${esc(noPrCode || matCode)}`
            : `Baris ${i + 1}`);

        const radioName = `tie_winner_item_${i}`;
        const tiedBullets = winner.tiedIndices.map((vIdx, idx) => {
          const vLabel = esc(winner.tiedNames[idx] || `Vendor ${vIdx + 1}`);
          return `<li style="margin-bottom:3px;">${vLabel}</li>`;
        }).join("");

        const radioChoices = winner.tiedIndices.map((vIdx, idx) => {
          const vLabel = esc(winner.tiedNames[idx] || `Vendor ${vIdx + 1}`);
          const checkedAttr = winner.isResolved && Number(winner.index) === Number(vIdx) ? "checked" : "";
          return `
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:13px; font-weight:400; color:#111827; margin-bottom:6px; user-select:none;">
              <input type="radio" name="${radioName}" data-tie-radio-item="${i}" value="${vIdx}" ${checkedAttr} style="width:15px; height:15px; margin:0; cursor:pointer; accent-color:#18181b;">
              <span>${vLabel}</span>
            </label>
          `;
        }).join("");

        tieBlocksHtml += `
          <div style="margin-top:12px;">
            <div style="font-size:13px; font-weight:600; color:#111827; margin-bottom:8px;">${rowLabel}</div>
            <div style="font-size:12.5px; color:#1f2937; margin-bottom:6px;">Harga terendah sama pada:</div>
            <ul style="margin:0 0 12px 20px; padding:0; font-size:13px; color:#111827; list-style-type:disc;">
              ${tiedBullets}
            </ul>
            <div style="font-size:12.5px; font-weight:600; color:#111827; margin-bottom:8px;">Pilih vendor pemenang:</div>
            <div style="margin-bottom:4px;">
              ${radioChoices}
            </div>
          </div>
        `;
      }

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
          it.noPr, it.item, it.material, it.description, idr(num(it.qty)), it.uom,
          finalVendor, idr(x.unit), idr(x.totalExcl), idr(x.totalIncl),
          idr(x.savingUnit), idr(x.savingTotal), pct
        ].map((v, idx) => `<td style="text-align:${idx === 3 ? 'left' : 'center'};">${esc(v) || "-"}</td>`).join("")}</tr>`;
      }).join("")}
        </tbody>
      `;
    }

    let rekapCard = $("priceRows").closest(".card");
    if (rekapCard) {
      let warnDiv = document.getElementById("tieWarningBox");
      if (!warnDiv) {
        warnDiv = document.createElement("div");
        warnDiv.id = "tieWarningBox";
        let priceRowsEl = document.getElementById("priceRows");
        priceRowsEl.parentNode.insertBefore(warnDiv, priceRowsEl.nextSibling);
      }

      if (hasTie && tieBlocksHtml !== "") {
        warnDiv.innerHTML = `
          <div style="background:#ffffff; color:#111827; padding:16px 18px; border-radius:6px; margin-top:12px; margin-bottom:4px; border:1px solid #e5e7eb;">
            <div style="font-size:13px; font-weight:700; color:#d97706; letter-spacing:0.2px; display:flex; align-items:center; gap:8px;">
              <span>⚠️</span>
              <span>TERDAPAT HARGA SERI</span>
            </div>
            ${tieBlocksHtml}
            <div style="margin-top:14px; padding-top:12px; border-top:1px solid #e5e7eb; font-size:12px; color:#4b5563;">
              Catatan: Mohon isi alasan pemilihan vendor pada kolom Catatan Tambahan (Opsional).
            </div>
          </div>
        `;
        warnDiv.style.display = "block";

        warnDiv.querySelectorAll("[data-tie-radio-item]").forEach(radio => {
          radio.addEventListener("change", (e) => {
            const itemIndex = Number(e.target.dataset.tieRadioItem);
            const selectedVendor = Number(e.target.value);
            const winner = getWinner(state.items[itemIndex], state.vendors);
            if (winner.tiedIndices.includes(selectedVendor)) {
              state.items[itemIndex].manualWinnerIdx = selectedVendor;
            }
            renderPriceRows();
            renderPadiData();
            sync();
          });
        });
      } else {
        warnDiv.innerHTML = "";
        warnDiv.style.display = "none";
      }

      let autoNoteDiv = document.getElementById("autoNoteBox");
      if (autoNoteDiv) {
        let hasGreen = false;
        let hasYellow = false;
        state.items.forEach(it => {
          const winner = getDisplayWinner(it, state.vendors, state.procurementType);
          if (!winner.price) return;
          if (winner.price > num(it.valuationPrice)) hasYellow = true;
          else hasGreen = true;
        });

        const noteItems = [];
        if (hasGreen) noteItems.push(`<li><span style="display:inline-block; width:10px; height:10px; background:#bbf7d0; border:1px solid #86efac; border-radius:2px; margin-right:4px;"></span><b>Hijau:</b> Harga pemenang sama dengan atau di bawah Valuation Price / Nilai PR.</li>`);
        if (hasYellow) noteItems.push(`<li><span style="display:inline-block; width:10px; height:10px; background:#fef08a; border:1px solid #fde047; border-radius:2px; margin-right:4px;"></span><b>Kuning:</b> Harga pemenang di atas Valuation Price / Nilai PR.</li>`);

        if (noteItems.length) {
          autoNoteDiv.innerHTML = `<div style="font-size: 11.5px; color: var(--ink); margin-top: 16px; padding: 12px; background: var(--surface); border: 1px solid var(--line); border-left: 4px solid #9ca3af; border-radius: 4px;">
            <b style="display:block; margin-bottom:6px;">Catatan Warna Rekap Harga:</b>
            <ul style="margin-left: 20px; color: var(--muted); font-style: normal; gap: 4px; display: flex; flex-direction: column;">${noteItems.join("")}</ul>
          </div>`;
          autoNoteDiv.style.display = "block";
        } else {
          autoNoteDiv.style.display = "none";
        }
      }
    }

    let buyerNoteInput = document.getElementById("buyerNoteInput");
    if (buyerNoteInput && buyerNoteInput.value !== (state.buyerNote || "")) {
      buyerNoteInput.value = state.buyerNote || "";
    }

    saveToLocal();
  } catch (e) {
    console.error("Terjadi error di fungsi sync:", e);
  }
}

function getData() {
  syncPadiDataSlots();

  const syncedItems = JSON.parse(JSON.stringify(state.items));
  if (state.procurementType === "repeat") {
    const repeatVendor = state.participantMode === "name"
      ? (state.participantsText[0]?.name || "")
      : (state.vendors[0] || "");
    syncedItems.forEach(it => {
      it.hasLastPO = true;
      it.lastPOVendor = repeatVendor;
    });
  }

  const sortedParticipantsText = JSON.parse(JSON.stringify(state.participantsText));
  if (state.procurementType !== "repeat") {
    sortedParticipantsText.sort(
      (a, b) => getParticipantStatusOrder(a.notes) - getParticipantStatusOrder(b.notes)
    );
  }

  return {
    procurementType: state.procurementType,
    participantMode: state.participantMode,
    vendors: JSON.parse(JSON.stringify(state.vendors)),
    items: syncedItems,

    historyPOsData: getUniquePOKeys().map(u => ({
      ...u,
      image: state.historyPOs[u.key] || null
    })),

    padiDataList: getUniquePOKeys().map(u => {
      let pd = state.padiData[u.key] || { pemenang: { link: "", image: null, vendorName: "" }, pembanding: [] };
      return {
        ...u,
        pemenang: pd.pemenang || { link: "", image: null, vendorName: "" },
        pembanding: pd.pembanding || []
      };
    }),

    participantsText: sortedParticipantsText,
    participantsImage: JSON.parse(JSON.stringify(state.participantsImage)),

    tax: num(state.tax || 11),
    manager: state.manager || "",
    buyer: state.buyer || "",
    buyerNote: state.buyerNote || "",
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

    const winner = getWinner(it, d.vendors);
    if (winner.isTie && !winner.isResolved) {
      let names = winner.tiedNames.filter(name => name.trim() !== "").join(" dan ");
      e.push(`Barang #${n}: Harga terendah sama antara ${names || "beberapa vendor"}. Silakan pilih vendor pemenang pada kolom PEMENANG di bagian Rekap Harga.`);
    }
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
          e.push(`Data Produk & Link Baris #${n} (Pembanding ${m} - ${pmb.vendorName || "-"}): Screenshot produk pembanding wajib diupload.`);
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
    if (e.length) {
      let html = e.map(x => `• ${esc(x)}`).join("<br>");
      html += `<div style="margin-top:12px; padding-top:10px; border-top:1px dashed #f87171; font-size:11.5px; line-height:1.4;">
        <b>💡 ARAHAN SIMPAN DATA:</b><br>
        PDF belum dapat dibuat karena terdapat peringatan di atas. Silakan simpan pekerjaan Anda sementara dengan mengklik tombol <b>EXPORT JSON</b> agar data tidak hilang.
      </div>`;
      $("errors").innerHTML = html;
      $("errors").classList.remove("hidden");
    } else {
      $("errors").innerHTML = "";
      $("errors").classList.add("hidden");
    }
  }
}
function showError(e) { showErrors([e]); }

function tableOptions(fontSize = 5.1) {
  return {
    theme: "grid",
    styles: { font: "helvetica", fontSize, cellPadding: 1.05, lineColor: [0, 0, 0], lineWidth: .18, overflow: "linebreak", textColor: [0, 0, 0] },
    headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle" },
    bodyStyles: { valign: "middle" },
    margin: { left: 9, right: 9, bottom: ACTIVE_DOC ? bottomMargin(ACTIVE_DOC) : 12 },
    tableLineColor: [0, 0, 0],
    tableLineWidth: .18,
    pageBreak: 'auto',
    rowPageBreak: 'avoid'
  };
}

function tableOptionsKesimpulan(fontSize) {
  let base = tableOptions(fontSize);
  base.rowPageBreak = 'auto';
  return base;
}

function tableOptionsRekap(fontSize) {
  let base = tableOptions(fontSize);
  base.rowPageBreak = 'auto';
  return base;
}

// ===== LAYOUT HELPER: batas halaman, blok atomik, ukuran gambar adaptif =====
const PAGE_TOP = 16;
let ACTIVE_DOC = null;
let SIG_FROM = Infinity;
let SIG_TO = Infinity;

function limitForPage(doc, pn) {
  const h = doc.internal.pageSize.getHeight();
  if (h < 250) return 200;
  return (pn >= SIG_FROM && pn <= SIG_TO) ? 258 : 285;
}
function pageLimit(doc) { return limitForPage(doc, doc.internal.getCurrentPageInfo().pageNumber); }
function bottomMargin(doc) { return doc.internal.pageSize.getHeight() - pageLimit(doc); }

function checkPageBreak(doc, currentY, requiredSpace) {
  if (currentY > PAGE_TOP && (currentY + requiredSpace > pageLimit(doc))) {
    doc.addPage();
    return PAGE_TOP;
  }
  return currentY;
}

function checkPageBreakLandscape(doc, currentY, requiredSpace) {
  if (currentY > PAGE_TOP && (currentY + requiredSpace > 200)) {
    doc.addPage('a4', 'landscape');
    return PAGE_TOP;
  }
  return currentY;
}

const _dimCache = new Map();
function imgDims(url) {
  if (!url) return Promise.resolve(null);
  if (_dimCache.has(url)) return Promise.resolve(_dimCache.get(url));
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => { const d = { w: im.naturalWidth, h: im.naturalHeight }; _dimCache.set(url, d); resolve(d); };
    im.onerror = () => resolve(null);
    im.src = url;
  });
}
function fitDims(d, maxW, maxH) {
  if (!d || !d.w || !d.h) return { w: 0, h: 0 };
  const r = Math.min(maxW / d.w, maxH / d.h, 1);
  return { w: d.w * r, h: d.h * r };
}

function seqBlock(blocks) {
  return {
    h: s => blocks.reduce((a, b) => a + b.h(s), 0),
    draw: async (doc, y, s) => { for (const b of blocks) y = await b.draw(doc, y, s); return y; }
  };
}
function textBlock(text, fontSize, bold, height) {
  return {
    h: () => height,
    draw: async (doc, y) => {
      doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(fontSize); doc.setTextColor(0, 0, 0);
      doc.text(text, 9, y);
      return y + height;
    }
  };
}
function imageBlock(dataUrl, d, maxW, maxH, after) {
  return {
    h: s => fitDims(d, maxW, maxH * s).h + after,
    draw: async (doc, y, s) => {
      const r = await addImage(doc, dataUrl, 9, y, maxW, maxH * s, "left", "top");
      return y + r.h + after;
    }
  };
}

function itemsTableOpts(items) {
  return {
    ...tableOptions(8.5),
    head: [["NO PR", "ITEM", "MATERIAL", "DESKRIPSI", "QTY", "UOM", "PLANT"]],
    body: items.map(it => [it.noPr, it.item, it.material, it.description, idr(num(it.qty)), it.uom, it.plant]),
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "normal", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: 0.18 },
    bodyStyles: { valign: "middle", textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.18, cellPadding: 2 },
    columnStyles: {
      0: { halign: "center", cellWidth: 22 },
      1: { halign: "center", cellWidth: 12 },
      2: { halign: "center", cellWidth: 24 },
      3: { halign: "left", cellWidth: 72 },
      4: { halign: "center", cellWidth: 16 },
      5: { halign: "center", cellWidth: 14 },
      6: { halign: "center", cellWidth: 32 }
    }
  };
}

function tableBlock(items) {
  const tmp = new jsPDF({ unit: "mm", format: [210, 5000] });
  tmp.autoTable({ ...itemsTableOpts(items), startY: 0, margin: { left: 9, right: 9, top: 0, bottom: 0 } });
  const th = (tmp.lastAutoTable ? tmp.lastAutoTable.finalY : 0) + 1;
  return {
    h: () => th + 4,
    draw: async (doc, y) => {
      doc.autoTable({ ...itemsTableOpts(items), startY: y });
      return (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 4;
    }
  };
}

function gridLayoutFor(n) {
  const columns = (n === 1) ? 1 : (n === 2 || n === 4) ? 2 : 3;
  const cellW = 192 / columns;
  return { columns, cellW, imageW: cellW - 4, textW: cellW - 4, maxImgH: columns === 1 ? 120 : (columns === 2 ? 95 : 80) };
}

// Grid gambar PADI di PDF: menampilkan nama vendor (jika ada) di atas gambar + link PaDi
async function gridBlock(doc, arr, showVendorName = false) {
  const L = gridLayoutFor(arr.length);
  const cells = [];
  for (const it of arr) {
    const link = it.link ? it.link.trim() : "";
    const vendorName = showVendorName && it.vendorName ? it.vendorName.trim() : "";
    doc.setFont("helvetica", "bold"); doc.setFontSize(7.5);
    const nameLines = vendorName ? doc.splitTextToSize(vendorName, L.textW) : [];
    doc.setFont("helvetica", "normal"); doc.setFontSize(6.5);
    const lines = link ? doc.splitTextToSize(link, L.textW) : [];
    cells.push({
      it, link, vendorName, nameLines,
      d: await imgDims(it.image),
      lines
    });
  }
  const rows = [];
  for (let i = 0; i < cells.length; i += L.columns) rows.push(cells.slice(i, i + L.columns));
  const nameH = c => c.nameLines.length > 0 ? c.nameLines.length * 3.5 + 1.5 : 0;
  const textH = c => c.link ? 4 + c.lines.length * 3 + 2 : 0;
  const cellH = (c, s) => nameH(c) + (c.it.image && c.d ? fitDims(c.d, L.imageW, L.maxImgH * s).h + 2 : 0) + textH(c);
  const rowH = (row, s) => Math.max(...row.map(c => cellH(c, s)));

  return {
    h: s => rows.reduce((a, row) => a + rowH(row, s) + 5, 0),
    draw: async (doc, y, s) => {
      for (const row of rows) {
        let maxH = 0;
        for (let c = 0; c < row.length; c++) {
          const cell = row[c];
          const cellX = 9 + c * L.cellW;
          let cy = y;
          if (cell.nameLines.length > 0) {
            doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(0, 0, 0);
            doc.text(cell.nameLines, cellX, cy + 3);
            cy += cell.nameLines.length * 3.5 + 1.5;
          }
          if (cell.it.image) {
            const r = await addImage(doc, cell.it.image, cellX, cy, L.imageW, L.maxImgH * s, "left", "top");
            cy += r.h + 2;
          }
          doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.setTextColor(0, 0, 0);
          if (cell.link) {
            doc.text("Link PADI :", cellX, cy + 3);
            cy += 4;
            doc.text(cell.lines, cellX, cy + 3);
            const urlToOpen = cell.link.startsWith("http") ? cell.link : "https://" + cell.link;
            doc.link(cellX, cy, L.textW, Math.max(5, cell.lines.length * 3), { url: urlToOpen });
            cy += cell.lines.length * 3 + 2;
          }
          maxH = Math.max(maxH, cy - y);
        }
        y += maxH + 5;
      }
      return y;
    }
  };
}

function fitScale(block, avail, minScale) {
  if (block.h(1) <= avail) return 1;
  if (block.h(minScale) > avail) return 0;
  let lo = minScale, hi = 1;
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (block.h(mid) <= avail) lo = mid; else hi = mid; }
  return lo;
}
const MIN_FILL = 0.55;
const MIN_FRESH = 0.45;

function canPlace(doc, y, block) {
  const pn = doc.internal.getCurrentPageInfo().pageNumber;
  if (fitScale(block, pageLimit(doc) - y, MIN_FILL)) return true;
  return fitScale(block, limitForPage(doc, pn + 1) - PAGE_TOP, MIN_FRESH) > 0;
}

async function placeBlock(doc, y, block) {
  let s = fitScale(block, pageLimit(doc) - y, MIN_FILL);
  if (!s) {
    if (y > PAGE_TOP) { doc.addPage(); y = PAGE_TOP; }
    s = fitScale(block, pageLimit(doc) - y, MIN_FRESH) || MIN_FRESH;
  }
  return block.draw(doc, y, s);
}

async function placeGroups(doc, y, groups, lead) {
  const flat = groups.flat();
  const whole = seqBlock(lead ? [lead, ...flat] : flat);
  if (groups.length <= 1 || canPlace(doc, y, whole)) return placeBlock(doc, y, whole);
  for (let i = 0; i < groups.length; i++) {
    const parts = (i === 0 && lead) ? [lead, ...groups[i]] : groups[i];
    y = await placeBlock(doc, y, seqBlock(parts));
  }
  return y;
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
        doc.addImage(dataUrl, format, finalX, finalY, w, h, undefined, format === "PNG" ? "FAST" : "NONE");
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
    ax = 250; aw = 38; ah = 22; col = 19; ay = 180;
  } else {
    ax = 163; aw = 38; ah = 22; col = 19; ay = 264;
  }

  doc.setFont("helvetica", "bold"); doc.setFontSize(5.5);
  doc.setDrawColor(0, 0, 0); doc.setTextColor(0, 0, 0);

  doc.rect(ax, ay, aw, ah);
  doc.line(ax + col, ay, ax + col, ay + ah);
  doc.line(ax, ay + 5.5, ax + aw, ay + 5.5);
  doc.line(ax, ay + 17, ax + aw, ay + 17);

  doc.text("Manager", ax + col / 2, ay + 3.8, { align: "center" });
  doc.text("Buyer", ax + col + col / 2, ay + 3.8, { align: "center" });

  if (data.managerSignature) await addImage(doc, data.managerSignature, ax + 1.5, ay + 6.2, 16, 10, "center", "middle");
  if (data.buyerSignature) await addImage(doc, data.buyerSignature, ax + col + 1.5, ay + 6.2, 16, 10, "center", "middle");

  doc.setFont("helvetica", "normal"); doc.setFontSize(5.2);
  doc.text(data.manager || "-", ax + col / 2, ay + 20.3, { align: "center", maxWidth: col - 2 });
  doc.text(data.buyer || "-", ax + col + col / 2, ay + 20.3, { align: "center", maxWidth: col - 2 });
}

async function buildPdf(data) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const M = 9;
  ACTIVE_DOC = doc; SIG_FROM = Infinity; SIG_TO = Infinity;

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

  // 1. REQUISITION
  y = checkPageBreak(doc, y, 30);
  y = sectionTitle(doc, "1. PERMINTAAN REQUISITION", y);

  doc.autoTable({ ...itemsTableOpts(data.items), startY: y });
  y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 7;

  // ===== 2. HISTORY PO =====
  let showTableHistory = data.items.length > 1;
  const titleBlk = (t) => ({
    h: () => 6,
    draw: async (d, yy) => sectionTitle(d, t, yy)
  });

  if (data.historyPOsData.length === 0) {
    y = checkPageBreak(doc, y, 15);
    y = sectionTitle(doc, "2. HISTORY PO", y);
  }
  for (let i = 0; i < data.historyPOsData.length; i++) {
    let u = data.historyPOsData[i];
    const parts = [];
    if (showTableHistory) parts.push(tableBlock(u.itemsList));
    if (u.image) {
      parts.push(imageBlock(u.image, await imgDims(u.image), 192, 100, 4));
    } else {
      parts.push(textBlock("Tidak ada screenshot History PO.", 6.5, false, 6));
    }
    y = await placeGroups(doc, y, [parts], i === 0 ? titleBlk("2. HISTORY PO") : null);
  }

  // ===== 3. PESERTA =====
  if (data.participantMode === "image") {
    if (data.participantsImage.length === 0) {
      y = checkPageBreak(doc, y, 15);
      y = sectionTitle(doc, "3. PESERTA", y);
    }
    for (let i = 0; i < data.participantsImage.length; i++) {
      let p = data.participantsImage[i];
      let lead = i === 0 ? titleBlk("3. PESERTA") : null;

      if (p.image) {
        const d = await imgDims(p.image);
        const blk = {
          h: s => fitDims(d, 65, 80 * s).h + 5,
          draw: async (doc2, yy, s) => {
            let imgRes = await addImage(doc2, p.image, M, yy, 65, 80 * s, "left", "top");
            if (p.notes) {
              doc2.setFont("helvetica", "bold"); doc2.setFontSize(8.5); doc2.setTextColor(0, 0, 0);
              doc2.text(p.notes, M + 68, yy + (imgRes.h / 2) + 2);
            }
            return yy + imgRes.h + 5;
          }
        };
        y = await placeGroups(doc, y, [[blk]], lead);
      } else {
        const blk = {
          h: () => 7,
          draw: async (doc2, yy) => {
            doc2.setFont("helvetica", "normal"); doc2.setFontSize(8.5); doc2.setTextColor(0, 0, 0);
            doc2.text(`${i + 1}. (Tidak ada gambar) ${p.notes}`, M, yy);
            return yy + 7;
          }
        };
        y = await placeGroups(doc, y, [[blk]], lead);
      }
    }
  } else {
    y = checkPageBreak(doc, y, 20);
    y = sectionTitle(doc, "3. PESERTA", y);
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
  let vCount = data.vendors.length;
  let forceLandscape = (!isRepeatOrder && vCount > 2);

  if (forceLandscape) {
    doc.addPage('a4', 'landscape');
    y = 16;
  } else {
    y = checkPageBreak(doc, y, 35);
  }

  y = sectionTitle(doc, "4. REKAP HARGA", y);

  let maxVendorsPerTable = isRepeatOrder ? 1 : (forceLandscape ? 4 : 2);
  let chunks = [];
  for (let c = 0; c < data.vendors.length; c += maxVendorsPerTable) {
    let vendorSlice = data.vendors.slice(c, c + maxVendorsPerTable);
    chunks.push({ list: vendorSlice, start: c });
  }
  if (chunks.length === 0) {
    chunks.push({ list: [""], start: 0 });
  }

  let hasGreenPdf = false;
  let hasYellowPdf = false;
  data.items.forEach(it => {
    const winnerInfo = getDisplayWinner(it, data.vendors, data.procurementType);
    const winnerPrice = num(it.prices[winnerInfo.index]);
    if (winnerPrice <= 0) return;
    if (winnerPrice > num(it.valuationPrice)) hasYellowPdf = true;
    else hasGreenPdf = true;
  });

  let noteBoxH = 0;
  {
    const hasColorNote = hasGreenPdf || hasYellowPdf;
    const mNote = data.buyerNote ? data.buyerNote.trim() : "";
    if (hasColorNote || mNote) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
      const mw = forceLandscape ? 277 : 192;
      const colorNotes = [];
      if (hasGreenPdf) colorNotes.push("• Warna hijau pada Rekap Harga berarti harga pemenang sama dengan atau di bawah Harga PR.");
      if (hasYellowPdf) colorNotes.push("• Warna kuning pada Rekap Harga berarti harga pemenang di atas Harga PR.");
      let lineCount = 1 + colorNotes.reduce((a, t) => a + doc.splitTextToSize(t, mw - 6).length, 0);
      if (mNote) mNote.split("\n").forEach(l => { if (l.trim()) lineCount += doc.splitTextToSize("• " + l.trim(), mw - 6).length; });
      noteBoxH = lineCount * 4.5 + 6;
    }
  }

  chunks.forEach((chunk, chunkIdx) => {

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

    chunk.list.forEach((v) => {
      rekapHeadRow1.push({ content: v || "-", colSpan: 2 });
    });

    let rekapHeadRow2 = [
      { content: "SATUAN" }, { content: "TANGGAL" }, { content: "VENDOR" }
    ];
    chunk.list.forEach(() => {
      rekapHeadRow2.push({ content: "SATUAN" }, { content: "TOTAL" });
    });

    const rekapHead = [rekapHeadRow1, rekapHeadRow2];
    const rekapBody = [];

    data.items.forEach((it) => {
      let winnerInfo = getDisplayWinner(it, data.vendors, data.procurementType);
      let valPrice = num(it.valuationPrice);

      let row = [
        { content: it.noPr, styles: { halign: 'center' } },
        { content: it.item, styles: { halign: 'center' } },
        { content: it.material, styles: { halign: 'center' } },
        { content: it.description, styles: { halign: 'left' } },
        { content: idr(num(it.qty)), styles: { halign: 'center' } },
        { content: it.uom, styles: { halign: 'center' } },
        { content: idr(valPrice), styles: { halign: 'center' } }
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

        if (vIdx >= data.vendors.length || !v) {
          row.push(
            { content: "-", styles: { halign: 'center' } },
            { content: "-", styles: { halign: 'center' } }
          );
        } else {
          let p = num(it.prices[vIdx]);
          let isWinner = (vIdx === winnerInfo.index && p > 0);

          let cellStyle = { halign: 'center' };
          let totalStyle = { halign: 'center' };

          if (isWinner) {
            let winColor = p > valPrice ? [254, 240, 138] : [187, 247, 208];
            cellStyle.fillColor = [...winColor];
            cellStyle.fontStyle = 'bold';
            totalStyle.fillColor = [...winColor];
            totalStyle.fontStyle = 'bold';
          }

          row.push(
            { content: p ? idr(p) : "-", styles: cellStyle },
            { content: p ? idr(num(it.qty) * p) : "-", styles: totalStyle }
          );
        }
      });

      rekapBody.push(row);
    });

    let rekapFontSize = forceLandscape ? 7.5 : 7.0;
    let rekapHeadFontSize = forceLandscape ? 8.0 : 7.2;

    let optRekap = tableOptionsRekap(rekapFontSize);
    optRekap.margin = { left: 9, right: 9, bottom: 12 };

    const rekapOpts = {
      ...optRekap,
      head: rekapHead,
      body: rekapBody,
      headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, fontSize: rekapHeadFontSize },
      bodyStyles: { valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, textColor: [0, 0, 0], minCellHeight: 8, fontSize: rekapFontSize },
      didParseCell: function (hook) {
        if (hook.section !== "body") return;
        const item = data.items[hook.row.index];
        if (!item) return;
        const win = getDisplayWinner(item, data.vendors, data.procurementType);
        const vendorStartCol = 10;
        const vendorCol = hook.column.index;
        const localVendorIndex = Math.floor((vendorCol - vendorStartCol) / 2);
        const actualVendorIndex = chunk.start + localVendorIndex;
        if (vendorCol < vendorStartCol || localVendorIndex >= chunk.list.length) return;
        if (actualVendorIndex !== win.index || !(win.price > 0)) return;
        const fill = win.price > num(item.valuationPrice) ? [254, 240, 138] : [187, 247, 208];
        hook.cell.styles.fillColor = [...fill];
        hook.cell.styles.fontStyle = "bold";
      }
    };

    if (chunkIdx > 0) {
      const tmp = new jsPDF({ unit: "mm", format: [forceLandscape ? 297 : 210, 5000] });
      tmp.autoTable({ ...rekapOpts, startY: 0, margin: { left: 9, right: 9, top: 0, bottom: 0 } });
      const tblH = (tmp.lastAutoTable ? tmp.lastAutoTable.finalY : 0) + 1;
      const isLast = chunkIdx === chunks.length - 1;
      const need = tblH + (isLast && noteBoxH ? 6 + noteBoxH + 2 : 0);
      const limit = forceLandscape ? 200 : pageLimit(doc);
      const pageFull = (forceLandscape ? 200 : limitForPage(doc, doc.internal.getCurrentPageInfo().pageNumber + 1)) - 16;
      if (y + need > limit && need <= pageFull) {
        if (forceLandscape) doc.addPage('a4', 'landscape'); else doc.addPage();
        y = 16;
      }
    }

    doc.autoTable({ ...rekapOpts, startY: y });

    y = doc.lastAutoTable.finalY + 6;
  });

  // ================= CATATAN DI BAWAH REKAP HARGA =================
  const hasColorNotePdf = hasGreenPdf || hasYellowPdf;
  let manualNote = data.buyerNote ? data.buyerNote.trim() : "";

  if (hasColorNotePdf || manualNote) {
    let combinedNotes = [];
    combinedNotes.push("Catatan:");

    if (hasGreenPdf) {
      combinedNotes.push("• Warna hijau pada Rekap Harga berarti harga pemenang sama dengan atau di bawah Harga PR.");
    }
    if (hasYellowPdf) {
      combinedNotes.push("• Warna kuning pada Rekap Harga berarti harga pemenang di atas Harga PR.");
    }

    if (manualNote) {
      manualNote.split("\n").forEach(line => {
        if (line.trim() !== "") combinedNotes.push("• " + line.trim());
      });
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    let maxWidth = forceLandscape ? 277 : 192;

    let formattedLines = [];
    combinedNotes.forEach(text => {
      let lines = doc.splitTextToSize(text, maxWidth - 6);
      formattedLines.push(...lines);
    });

    let boxHeight = (formattedLines.length * 4.5) + 6;
    let reqSpace = boxHeight + 10;

    if (forceLandscape) {
      y = checkPageBreakLandscape(doc, y, reqSpace);
    } else {
      y = checkPageBreak(doc, y, reqSpace);
    }

    doc.setDrawColor(220, 220, 220);
    doc.setFillColor(249, 250, 251);
    doc.rect(M, y, maxWidth, boxHeight, "FD");

    let textY = y + 6;
    doc.setTextColor(50, 50, 50);
    formattedLines.forEach(line => {
      if (line === "Catatan:") {
        doc.setFont("helvetica", "bold");
        doc.text(line, M + 3, textY);
        doc.setFont("helvetica", "normal");
      } else {
        doc.text(line, M + 5, textY);
      }
      textY += 4.5;
    });

    y += boxHeight + 8;
  }

  if (forceLandscape) {
    doc.addPage('a4', 'portrait');
    y = 16;
  }

  // ===== 5. KESIMPULAN =====
  SIG_FROM = doc.internal.getCurrentPageInfo().pageNumber;
  y = checkPageBreak(doc, y, 35);
  SIG_FROM = doc.internal.getCurrentPageInfo().pageNumber;
  const kesimpulanStartPage = SIG_FROM;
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
      { content: idr(q), styles: { halign: 'center' } },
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

  let kesimpulanFontSize = 6.0;
  let kesimpulanHeadFontSize = 6.5;

  doc.autoTable({
    ...tableOptionsKesimpulan(kesimpulanFontSize),
    startY: y,
    head: kesimpulanHead,
    body: kesimpulanBody,
    headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: "bold", halign: "center", valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, fontSize: kesimpulanHeadFontSize },
    bodyStyles: { valign: "middle", lineColor: [0, 0, 0], lineWidth: .18, textColor: [0, 0, 0], minCellHeight: 8, fontSize: kesimpulanFontSize },
    columnStyles: {
      0: { cellWidth: 17, halign: 'center' },
      1: { cellWidth: 10, halign: 'center' },
      2: { cellWidth: 16, halign: 'center' },
      3: { cellWidth: 'auto', halign: 'left' },
      4: { cellWidth: 11, halign: 'center' },
      5: { cellWidth: 10, halign: 'center' },
      6: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
      7: { cellWidth: 14, halign: 'center' },
      8: { cellWidth: 15, halign: 'center' },
      9: { cellWidth: 15, halign: 'center' },
      10: { cellWidth: 14, halign: 'center' },
      11: { cellWidth: 16, halign: 'center' },
      12: { cellWidth: 13, halign: 'center' }
    }
  });
  const kesimpulanEndPage = doc.internal.getNumberOfPages();
  SIG_TO = kesimpulanEndPage;
  y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y) + 8;

  // ===== 6. DATA PRODUK DAN LINK PADI =====
  let showTablePadi = data.items.length > 1;
  const padiTitle = {
    h: () => 6,
    draw: async (d, yy) => sectionTitle(d, "6. DATA PRODUK DAN LINK PADI", yy)
  };

  if (data.padiDataList.length === 0) {
    y = checkPageBreak(doc, y, 15);
    y = sectionTitle(doc, "6. DATA PRODUK DAN LINK PADI", y);
  }

  for (let i = 0; i < data.padiDataList.length; i++) {
    let u = data.padiDataList[i];

    let validPembanding = u.pembanding.filter(p => p.image || p.link);
    let validPemenang = [];
    if (u.pemenang && (u.pemenang.image || u.pemenang.link)) validPemenang.push(u.pemenang);

    const g1 = [], g2 = [];
    if (showTablePadi) g1.push(tableBlock(u.itemsList));

    if (data.procurementType === "repeat") {
      if (validPemenang.length > 0) g1.push(await gridBlock(doc, validPemenang, true));
    } else {
      if (validPembanding.length > 0) {
        g1.push(seqBlock([textBlock("VENDOR PEMBANDING:", 8, true, 5), await gridBlock(doc, validPembanding, true)]));
      }
      if (validPemenang.length > 0) {
        g2.push(seqBlock([textBlock("VENDOR PEMENANG:", 8, true, 5), await gridBlock(doc, validPemenang, true)]));
      }
    }

    const groups = [g1, g2].filter(g => g.length > 0);
    if (groups.length === 0) continue;
    y = await placeGroups(doc, y, groups, i === 0 ? padiTitle : null);
  }

  for (let i = kesimpulanStartPage; i <= kesimpulanEndPage; i++) {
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
      console.error("Gagal merender Preview:", err);
      if ($("previewStatus")) $("previewStatus").textContent = "Preview Gagal. Amankan via EXPORT JSON.";
      showError(`Gagal membuat Preview PDF (Error: ${err.message}). Silakan simpan data Anda menggunakan tombol EXPORT JSON.`);
    }
  }, 400);
}

function bindInputs() {
  if ($("repeatBtn")) $("repeatBtn").onclick = () => setProcurement("repeat");
  if ($("nonRepeatBtn")) $("nonRepeatBtn").onclick = () => setProcurement("non-repeat");
  if ($("addItemBtn")) {
    $("addItemBtn").onclick = () => {
      state.items.push(blankItem());
      renderRequisition(); renderHistoryPOs(); syncVendorsFromParticipants(); renderPriceRows(); renderPadiData(); sync();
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
      saveToLocal();
    });
  }

  if ($("resetBtn")) $("resetBtn").onclick = () => {
    if (confirm("Hapus semua data dan gambar?")) {
      localStorage.removeItem("padiProcurementState");
      location.reload();
    }
  };

  if ($("exportJsonBtn")) {
    $("exportJsonBtn").onclick = exportJSON;
  }

  if ($("importJsonBtn")) {
    $("importJsonBtn").onclick = () => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json";
      input.onchange = e => {
        if (e.target.files.length) importJSON(e.target.files[0]);
      };
      input.click();
    };
  }

  if ($("previewBtn")) {
    $("previewBtn").onclick = () => {
      const hasUnresolvedTie = state.items.some(it => {
        const winner = getDisplayWinner(it, state.vendors, state.procurementType);
        return winner.isTie && !winner.isResolved;
      });
      if (hasUnresolvedTie) {
        if ($("previewColumn")) $("previewColumn").style.display = "none";
        if ($("mainLayout")) $("mainLayout").classList.add("mode-input");
        showError("Masih ada harga terendah yang sama dan belum dipilih pemenangnya. Silakan pilih vendor pada kolom PEMENANG di bagian Rekap Harga.");
        if ($("errors")) $("errors").scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }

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
      const e = validate();
      showErrors(e);
      if (e.length) {
        if ($("errors")) $("errors").scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }

      try {
        const doc = await buildPdf(getData());

        let defaultFileName = (state.items.length > 0 && state.items[0].noPr) ? state.items[0].noPr : "dokumen";
        let finalFileName = state.fileName && state.fileName.trim() !== "" ? state.fileName.trim() : `Pengadaan_PADI_UMKM_${defaultFileName}`;
        if (!finalFileName.toLowerCase().endsWith(".pdf")) finalFileName += ".pdf";

        doc.save(finalFileName);
      } catch (err) {
        console.error("Gagal Download PDF:", err);
        showError(`Sistem Gagal Membuat PDF (Error: ${err.message}). Silakan simpan data Anda menggunakan tombol EXPORT JSON.`);
        if ($("errors")) $("errors").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      if (e.target.tagName === "TEXTAREA") return;

      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") {
        e.preventDefault();
        const focusable = Array.from(document.querySelectorAll('input:not([type="hidden"]), select, textarea, button'))
          .filter(el => el.offsetParent !== null && !el.disabled);
        const index = focusable.indexOf(e.target);
        if (index > -1 && index < focusable.length - 1) {
          focusable[index + 1].focus();
        }
      }
    }
  });
}

// Inisialisasi Aplikasi
initExtraUI();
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