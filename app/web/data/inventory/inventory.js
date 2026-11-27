(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const api = "/api/inventory";
  const fields = ["name", "category", "colour", "swatch", "brand", "code", "unit", "unitPrice", "currency", "minimum", "notes", "stock"];
  const fieldNames = {
    name: "item name",
    category: "category",
    colour: "colour",
    swatch: "swatch",
    brand: "brand",
    code: "code",
    unit: "unit",
    unitPrice: "unit price",
    currency: "currency",
    minimum: "vessel minimum",
    notes: "notes",
    stock: "location counts"
  };
  const limits = {
    name: 400,
    category: 120,
    colour: 180,
    brand: 180,
    code: 240,
    unit: 100,
    notes: 8000
  };
  const columns = [["name", "Item", true], ["category", "Category", false, false], ["colour", "Colour"], ["brand", "Brand"], ["code", "Code"], ["stock", "Onboard quantity"], ["unit", "Unit"], ["locations", "Locations"], ["price", "Unit price"], ["minimum", "Vessel minimum", false, false], ["notes", "Notes", false, false]];
  const number = new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: 8
  });
  let model = {
    items: [],
    categories: [],
    locations: [],
    sourceNotes: []
  };
  let active = "",
    ready = false,
    sequence = 0,
    busy = false,
    draft,
    conflict,
    requestKey;
  const fieldChanged = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const norm = v => String(v ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-GB").trim();
  const clone = x => JSON.parse(JSON.stringify(x));
  const key = () => window.crypto?.randomUUID?.() || "item-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function option(label, value) {
    const el = node("option", label);
    el.value = value;
    return el;
  }
  function datalist(id, values) {
    $(id).replaceChildren(...[...new Set(values.filter(Boolean))].map(v => option(v, v)));
  }
  function notice(message = "", problem = false) {
    $("status").textContent = message;
    $("status").classList.toggle("problem", problem);
  }
  function error(message = "") {
    $("edit-error").textContent = message;
    $("edit-error").hidden = !message;
  }
  function setBusy(value) {
    busy = value;
    $("form").querySelectorAll("button,input,select,textarea").forEach(el => el.disabled = value);
    if (!value) {
      $("swatch").disabled = !$("use-swatch").checked;
      $("save").disabled = $("remove").disabled = Boolean(conflict);
    }
    $("save").textContent = value ? "Saving…" : "Save item";
  }
  async function request(url, opts = {}) {
    const res = await fetch(url, {
      cache: "no-store",
      ...opts
    });
    let data;
    try {
      data = await res.json();
    } catch {
      throw Error("The inventory service did not respond. Open the updated onboard server.");
    }
    if (!res.ok) throw Object.assign(new Error(data.error || "The change could not be saved."), {
      status: res.status,
      current: data.current
    });
    return data;
  }
  function applyModel(result) {
    if (!Array.isArray(result.items) || !Array.isArray(result.categories) || !Array.isArray(result.locations)) throw Error("The server returned an incomplete inventory.");
    model = result;
    ready = true;
    if (active && !model.categories.includes(active)) active = "";
    const old = $("location").value;
    $("location").replaceChildren(option("All locations", ""), ...model.locations.map(v => option(v, v)));
    if (model.locations.includes(old)) $("location").value = old;
    datalist("category-options", model.categories);
    datalist("location-options", model.locations);
    datalist("unit-options", model.items.map(it => it.unit).concat(["each", "L", "kg", "m"]));
    datalist("brand-options", model.items.map(it => it.brand));
    $("add").disabled = false;
    categories();
    render();
  }
  async function refresh({
    quiet = false
  } = {}) {
    if (location.protocol === "file:") {
      $("empty").textContent = "Open Inishmore OS through the onboard server to view inventory.";
      $("reload").disabled = true;
      return false;
    }
    const seq = ++sequence;
    try {
      const result = await request(api);
      if (seq !== sequence) return false;
      applyModel(result);
      if (!quiet) notice();
      return true;
    } catch (e) {
      if (seq !== sequence) return false;
      notice(ready ? "Could not refresh. The register shows the last loaded copy. " + e.message : "Could not load onboard inventory. " + e.message, true);
      if (!ready) $("empty").textContent = "Inventory unavailable. Use Refresh to retry.";
      return false;
    }
  }
  function categories() {
    const nav = $("categories");
    nav.replaceChildren();
    for (const name of ["", ...model.categories]) {
      const b = node("button", name || "All inventory", "category-tab");
      b.type = "button";
      b.setAttribute("aria-pressed", String(name === active));
      b.dataset.category = name;
      nav.append(b);
    }
  }
  function counts(stock) {
    const known = stock.filter(s => Number.isFinite(s.quantity));
    return {
      complete: stock.length > 0 && known.length === stock.length,
      known: known.length,
      sum: known.reduce((v, s) => v + s.quantity, 0)
    };
  }
  function selectedStock(item, locationName) {
    return locationName ? item.stock.filter(s => s.location === locationName) : item.stock;
  }
  function shown() {
    const locationName = $("location").value,
      filter = $("stock-filter").value,
      words = norm($("search").value).split(/\s+/).filter(Boolean);
    return model.items.filter(item => {
      if (active && active !== item.category) return false;
      const rows = selectedStock(item, locationName);
      if (locationName && !rows.length) return false;
      const cnt = counts(rows);
      if (filter === "unknown" && cnt.complete || filter === "zero" && (!cnt.complete || cnt.sum !== 0) || filter === "positive" && cnt.sum <= 0) return false;
      if (filter === "low") {
        const total = counts(item.stock);
        if (item.minimum === null || !total.complete || total.sum >= item.minimum) return false;
      }
      if (words.length === 0) return true;
      const searchable = norm([item.name, item.category, item.brand, item.code, item.colour, item.notes, item.unit, ...item.stock.map(s => s.location)].join(" "));
      return words.every(word => searchable.includes(word));
    });
  }
  function sourceText(item) {
    return [item.source, item.referenceQuantity != null && item.referenceLabel ? [item.referenceLabel, number.format(item.referenceQuantity), item.referenceUnit || "(unit unconfirmed)"].join(" ") : ""].filter(Boolean).join(" · ");
  }
  function quantityCell(item, rows, locationName) {
    const frag = document.createDocumentFragment(),
      count = counts(rows);
    if (count.complete) {
      frag.append(node("span", number.format(count.sum), "qty"));
      if (item.revision === 1 && item.source && item.notes) frag.append(node("small", item.notes, "reference-value"));
      const vessel = counts(item.stock);
      if (item.minimum !== null && vessel.complete && vessel.sum < item.minimum) {
        const shortage = number.format(item.minimum - vessel.sum);
        frag.append(node("span", shortage + " below vessel minimum", "sub low"));
      }
    } else {
      if (count.known) frag.append(node("span", number.format(count.sum) + " counted", "qty"));
      frag.append(node("span", count.known ? "Other locations uncounted" : "Not counted", "needs"));
      if (item.referenceQuantity !== null && item.referenceQuantity !== undefined && (!locationName || item.stock.length <= 1)) {
        const amount = number.format(item.referenceQuantity) + (item.referenceUnit ? " " + item.referenceUnit : " · unit unconfirmed");
        frag.append(node("small", amount + " · " + (item.referenceLabel || "Workbook reference"), "reference-value"));
      }
    }
    return frag;
  }
  function rowFor(item, locationName) {
    const tr = node("tr"),
      rows = selectedStock(item, locationName);
    function td(col, value) {
      const cell = node("td");
      cell.dataset.col = col;
      if (value instanceof Node) cell.append(value);else if (value !== "" && value !== null && value !== undefined) cell.textContent = value;else {
        cell.append(node("span", "—", "missing"));
      }
      tr.append(cell);
    }
    const link = node("button", item.name, "item-link");
    link.type = "button";
    link.dataset.item = String(item.id);
    link.setAttribute("aria-label", "Edit " + item.name);
    td("name", link);
    td("category", item.category);
    const colour = node("span", undefined, "color-cell");
    if (/^#[\da-f]{6}$/i.test(item.swatch)) {
      const dot = node("i", undefined, "dot");
      dot.style.backgroundColor = item.swatch;
      dot.title = "Colour swatch " + item.swatch;
      dot.setAttribute("aria-hidden", "true");
      colour.append(dot);
    }
    if (item.colour || item.swatch) colour.append(node("span", item.colour || item.swatch));
    td("colour", colour.childNodes.length ? colour : null);
    td("brand", item.brand);
    td("code", item.code);
    td("stock", quantityCell(item, rows, locationName));
    td("unit", item.unit);
    const locations = document.createDocumentFragment();
    rows.forEach(s => locations.append(node("span", rows.length === 1 ? s.location : s.location + " · " + (s.quantity == null ? "Not counted" : number.format(s.quantity)), "stock-loc")));
    td("locations", rows.length ? locations : null);
    td("price", Number.isFinite(item.unitPrice) ? [item.currency, number.format(item.unitPrice)].filter(Boolean).join(" ") : null);
    td("minimum", Number.isFinite(item.minimum) ? number.format(item.minimum) : null);
    td("notes", item.notes);
    return tr;
  }
  function render() {
    if (!ready) return;
    const rows = shown(),
      locationName = $("location").value,
      unc = rows.filter(item => !counts(selectedStock(item, locationName)).complete).length;
    $("qty-head").textContent = locationName ? "At location" : "Onboard";
    $("table-title").textContent = active || "Stock register";
    $("result-count").textContent = rows.length + (rows.length === 1 ? " item" : " items") + (unc ? " · " + unc + (unc === 1 ? " needs a count" : " need a count") : "");
    $("items").replaceChildren(...rows.map(item => rowFor(item, locationName)));
    $("empty").hidden = rows.length > 0;
    $("empty").textContent = model.items.length ? "No items match these filters." : "No items in the inventory.";
    const notes = (model.sourceNotes || []).filter(n => !active || n.category === active);
    $("sources").hidden = !notes.length;
    $("source-notes").replaceChildren(...notes.map(n => {
      const p = node("p");
      p.append(node("strong", n.category + " "), document.createTextNode(n.text));
      return p;
    }));
  }
  function blank() {
    return {
      name: "",
      category: active || "",
      brand: "",
      colour: "",
      swatch: "",
      code: "",
      unit: "",
      unitPrice: null,
      currency: "",
      minimum: null,
      notes: "",
      stock: []
    };
  }
  function loadEditor(item) {
    for (const f of fields.filter(f => f !== "stock" && f !== "swatch")) $(f).value = item[f] ?? "";
    $("use-swatch").checked = Boolean(item.swatch);
    $("swatch").value = item.swatch || "#008000";
    $("swatch").disabled = !item.swatch;
    $("locations-edit").replaceChildren();
    if (item.stock.length) item.stock.forEach(addLocation);else addLocation({
      location: "",
      quantity: null
    });
  }
  function addLocation(s) {
    const row = node("div", undefined, "location-row");
    const label = node("label"),
      name = node("input"),
      qtyLabel = node("label"),
      qty = node("input");
    name.type = "text";
    name.maxLength = 200;
    name.setAttribute("list", "location-options");
    name.placeholder = "e.g. Deck 5";
    name.value = s.location || "";
    name.dataset.field = "location";
    name.setAttribute("autocomplete", "off");
    qty.type = "number";
    qty.min = "0";
    qty.step = "any";
    qty.dataset.field = "quantity";
    qty.placeholder = "Not counted";
    qty.value = s.quantity ?? "";
    label.append(node("span", "Location", "field-label"), name);
    qtyLabel.append(node("span", "Quantity", "field-label"), qty);
    const remove = node("button", "×", "row-remove");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove location");
    remove.addEventListener("click", () => {
      row.remove();
    });
    row.append(label, qtyLabel, remove);
    $("locations-edit").append(row);
    return name;
  }
  function openEditor(item) {
    draft = clone(item);
    conflict = null;
    requestKey = key();
    $("edit-title").textContent = item.id ? "Edit item" : "Add item";
    $("edit-context").textContent = item.id ? item.category : "Onboard inventory";
    $("remove").hidden = !item.id;
    $("item-source").textContent = sourceText(item);
    error();
    $("conflict").hidden = true;
    setBusy(false);
    loadEditor(item);
    $("editor").showModal();
    $("name").focus();
  }
  function readEditor() {
    const next = blank();
    for (const name of Object.keys(limits)) next[name] = $(name).value.trim();
    next.swatch = $("use-swatch").checked ? $("swatch").value.toUpperCase() : "";
    next.currency = $("currency").value.trim().toUpperCase();
    for (const name of ["unitPrice", "minimum"]) next[name] = $(name).value.trim() === "" ? null : Number($(name).value);
    next.stock = [...$("locations-edit").querySelectorAll(".location-row")].map(row => {
      const loc = row.querySelector('[data-field="location"]').value.trim(),
        s = row.querySelector('[data-field="quantity"]').value;
      return {
        location: loc,
        quantity: s === "" ? null : Number(s)
      };
    }).filter(s => s.location || s.quantity !== null);
    return next;
  }
  function delta(base, next) {
    return Object.fromEntries(fields.filter(f => fieldChanged(base[f], next[f])).map(f => [f, next[f]]));
  }
  function closeEditor() {
    if (busy) return;
    if (draft && Object.keys(delta(draft, readEditor())).length && !window.confirm("Discard the changes to this item?")) return;
    $("editor").close();
  }
  function onConflict(latest) {
    if (!latest) {
      error("This item has changed. Refresh the register before editing it again.");
      return;
    }
    conflict = latest;
    const labels = Object.keys(delta(draft, latest)).map(f => fieldNames[f]);
    $("conflict-message").textContent = "Another PC saved this item. Changed fields: " + (labels.join(", ") || "item details") + ".";
    $("conflict").hidden = false;
    error();
  }
  function mergeStocks(original, edited, latest) {
    const map = rows => new Map(rows.map(s => [norm(s.location), s]));
    const old = map(original),
      mine = map(edited),
      merged = map(latest);
    for (const k of old.keys()) if (!mine.has(k)) merged.delete(k);
    for (const [k, s] of mine) if (!old.has(k) || fieldChanged(s, old.get(k))) merged.set(k, s);
    return [...merged.values()];
  }
  function resolveConflict(keepMine) {
    if (!conflict) return;
    const diff = keepMine ? delta(draft, readEditor()) : {};
    if (diff.stock) diff.stock = mergeStocks(draft.stock, diff.stock, conflict.stock);
    draft = clone(conflict);
    conflict = null;
    $("conflict").hidden = true;
    loadEditor({
      ...draft,
      ...diff
    });
    setBusy(false);
    $("edit-context").textContent = draft.category;
    error(keepMine ? "Your edits are ready to review. Save item to apply them." : "The latest saved values are shown.");
  }
  let lastPosted = null;
  async function saveItem() {
    if (!draft || busy || conflict) return;
    error();
    if (!$("form").reportValidity()) return;
    const next = readEditor();
    if (!next.name || !next.category) {
      error("Enter an item name and a category.");
      return;
    }
    if (next.currency && !/^[A-Z]{3}$/.test(next.currency) || next.unitPrice !== null && !next.currency) {
      error("Enter a three-letter currency for the unit price, such as EUR.");
      $("currency").focus();
      return;
    }
    if (next.stock.some(s => !s.location)) {
      error("Enter a location for every quantity. Use Onboard if the exact location is unknown.");
      return;
    }
    const names = next.stock.map(s => norm(s.location));
    if (new Set(names).size !== names.length) {
      error("Each location can appear once per item.");
      return;
    }
    const changed = delta(draft, next),
      editing = Boolean(draft.id);
    if (editing && !Object.keys(changed).length) {
      $("editor").close();
      return;
    }
    const payload = editing ? {
      revision: draft.revision,
      ...changed
    } : next;
    if (!editing && lastPosted !== null && lastPosted !== JSON.stringify(payload)) requestKey = key();
    if (!editing) lastPosted = JSON.stringify(payload);
    const headers = {
      "Content-Type": "application/json"
    };
    if (!editing) headers["Idempotency-Key"] = requestKey;
    setBusy(true);
    try {
      const saved = await request(api + "/items" + (editing ? "/" + draft.id : ""), {
        method: editing ? "PATCH" : "POST",
        headers,
        body: JSON.stringify(payload)
      });
      const idx = model.items.findIndex(it => it.id === saved.item.id);
      if (idx < 0) model.items.push(saved.item);else model.items[idx] = saved.item;
      $("editor").close();
      render();
      notice(saved.item.name + " saved.");
      await refresh({
        quiet: true
      });
    } catch (e) {
      if (e.status === 409 && e.current) onConflict(e.current);else error(e.message || "Could not save the item.");
    } finally {
      setBusy(false);
    }
  }
  async function removeItem() {
    if (!draft?.id || busy || conflict) return;
    if (!window.confirm("Remove “" + draft.name + "” and its stock quantities from the shared inventory?")) return;
    setBusy(true);
    error();
    try {
      await request(api + "/items/" + draft.id, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          revision: draft.revision
        })
      });
      const name = draft.name;
      model.items = model.items.filter(it => it.id !== draft.id);
      $("editor").close();
      render();
      notice(name + " removed.");
      await refresh({
        quiet: true
      });
    } catch (e) {
      if (e.status === 409 && e.current) onConflict(e.current);else error(e.message || "Could not remove the item.");
    } finally {
      setBusy(false);
    }
  }
  for (const [id, max] of Object.entries(limits)) $(id).maxLength = max;
  $("categories").addEventListener("click", e => {
    const b = e.target.closest("button[data-category]");
    if (!b) return;
    active = b.dataset.category;
    categories();
    render();
  });
  $("search").addEventListener("input", render);
  $("location").addEventListener("change", render);
  $("stock-filter").addEventListener("change", render);
  $("reload").addEventListener("click", () => refresh());
  $("add").addEventListener("click", () => {
    lastPosted = null;
    openEditor(blank());
  });
  $("items").addEventListener("click", e => {
    const b = e.target.closest("[data-item]");
    if (!b) return;
    const item = model.items.find(it => it.id === Number(b.dataset.item));
    if (item) openEditor(item);
  });
  $("use-swatch").addEventListener("change", () => $("swatch").disabled = !$("use-swatch").checked);
  $("add-location").addEventListener("click", () => addLocation({
    location: "",
    quantity: null
  }).focus());
  $("rebase").addEventListener("click", () => resolveConflict(true));
  $("take-latest").addEventListener("click", () => resolveConflict(false));
  $("remove").addEventListener("click", removeItem);
  $("close").addEventListener("click", closeEditor);
  $("cancel").addEventListener("click", closeEditor);
  $("editor").addEventListener("cancel", e => {
    e.preventDefault();
    closeEditor();
  });
  $("editor").addEventListener("close", () => {
    draft = null;
    conflict = null;
  });
  $("form").addEventListener("submit", e => {
    e.preventDefault();
    saveItem();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !$("editor").open && ready) refresh({
      quiet: true
    });
  });
  window.addEventListener("beforeunload", e => {
    if (draft && $("editor").open && (busy || Object.keys(delta(draft, readEditor())).length)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  if (window.IOSColumns) window.IOSColumns.mount({
    host: $("column-control"),
    root: $("stock-table"),
    key: "inventory-stock",
    columns
  });
  refresh();
})();
