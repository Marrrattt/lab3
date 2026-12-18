"use strict";

const app = document.getElementById("app");
const page = location.pathname;
const query = new URLSearchParams(location.search);
const names = {books: "Книги", authors: "Авторы", customers: "Покупатели", orders: "Заказы", order_items: "Позиции заказов"};
const titles = {
  id: "ID", name: "Имя", country: "Страна", title: "Название", isbn: "ISBN", stock: "Остаток",
  price: "Цена, ₽", email: "Электронная почта", phone: "Телефон", author_id: "Автор",
  customer_id: "Покупатель", order_id: "Заказ", book_id: "Книга", quantity: "Количество",
  unit_price: "Цена за шт., ₽", status: "Статус", created_at: "Дата заказа"
};
const references = {author_id: "authors", customer_id: "customers", order_id: "orders", book_id: "books"};
const statuses = {new: "Новый", paid: "Оплачен", shipped: "Отправлен", cancelled: "Отменён"};
const sections = {"/home": "Главная", "/browse": "Просмотр", "/add": "Добавление", "/edit": "Изменение"};
const table = query.get("table") ?? "books";
const booksUrl = path => path + "?table=" + table;
let session;
let columns;
const optionsByKey = {status: statuses};

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function link(text, href, style = "") {
  const node = el("a", style, text);
  node.href = href;
  return node;
}

function button(text, onClick, style = "secondary") {
  const node = el("button", style, text);
  node.type = "button";
  node.onclick = onClick;
  return node;
}

function select(options, initial) {
  const node = el("select");
  for (const [value, label] of Object.entries(options)) node.add(new Option(label, value));
  if (initial !== undefined) node.value = initial;
  return node;
}

const message = el("div", "message");
message.setAttribute("role", "status");

function notice(text, success = false) {
  message.classList.toggle("success", success);
  message.replaceChildren(text);
  if (success) message.append(" ", link("Открыть таблицу →", booksUrl("/browse")));
  if (text) message.scrollIntoView({block: "nearest"});
}

async function request(path, data) {
  const headers = {"Content-Type": "application/json"};
  if (session) headers["X-CSRF-Token"] = session.csrf;
  const response = await fetch("/api/" + path, data ? {method: "POST", headers, body: JSON.stringify(data)} : {});
  if (response.status === 401 && page !== "/login") location.replace("/login");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

async function operation(data) {
  return (await request("operation", data)).result;
}

function submit(form, handler) {
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.inert) return;
    form.inert = true;
    notice("");
    try {
      await handler();
    } catch (error) {
      notice(error instanceof TypeError ? "Сервер недоступен. Проверьте соединение." : error.message);
    } finally {
      form.inert = false;
    }
  };
}

function login() {
  app.append(document.getElementById("login").content.cloneNode(true));
  const form = app.querySelector("form");
  form.querySelector(".message").replaceWith(message);
  const password = form.elements.password;
  const eye = form.querySelector(".eye");
  eye.onclick = () => {
    const visible = password.type === "password";
    password.type = visible ? "text" : "password";
    eye.title = visible ? "Скрыть пароль" : "Показать пароль";
    eye.setAttribute("aria-label", eye.title);
    eye.classList.toggle("visible", visible);
  };
  submit(form, async () => {
    await request("login", Object.fromEntries(new FormData(form)));
    location.replace("/home");
  });
}

function header() {
  const top = el("header");
  const brand = link("", "/home", "brand");
  brand.append(el("i"), "Переплёт");
  const nav = el("nav");
  for (const [path, title] of Object.entries(sections)) {
    const item = link(title, path);
    if (page === path) item.setAttribute("aria-current", "page");
    nav.append(item);
  }
  const exit = button("Выйти", async () => {
    try {
      await request("logout", {});
      location.replace("/login");
    } catch (error) { notice(error.message); }
  }, "exit");
  exit.title = session.username;
  top.append(brand, nav, exit);
  app.append(top);
}

function home() {
  const panel = el("section", "home");
  const menu = el("div", "menu");
  menu.append(el("small", "", "Учётная запись · " + session.username), el("h1", "", "Книжный магазин"), message);
  const actions = [
    ["/browse", "Просмотреть таблицы", "Найти книги, авторов и заказы"],
    ["/add", "Добавить записи", "Создать одну или несколько записей"],
    ["/edit", "Изменить данные", "Обновить выбранные строки"]
  ];
  for (const [href, title, detail] of actions) {
    const row = link("", href, "action");
    const text = el("div");
    text.append(el("strong", "", title), el("span", "", detail));
    row.append(text, el("b", "", "↗"));
    menu.append(row);
  }
  panel.append(menu, el("div", "photo"));
  app.append(panel);
}

function input(key, value = "", optional = false) {
  const label = el("label", "", titles[key]);
  const control = optionsByKey[key] ? select(optionsByKey[key]) : el("input");
  if (control.tagName === "SELECT") {
    if (key !== "status" || optional) control.prepend(new Option(optional ? "Любой" : "Выберите…", ""));
    control.value = value || (key === "status" && !optional ? "new" : "");
  } else {
    if (["quantity", "stock", "unit_price", "price", "id"].includes(key)) {
      control.type = "number";
      control.min = ["quantity", "id"].includes(key) ? 1 : 0;
      control.step = ["unit_price", "price"].includes(key) ? "0.01" : "1";
    }
    if (key === "email") control.type = "email";
    if (key === "created_at") {
      control.type = "datetime-local";
      control.step = "any";
      if (value) {
        const date = new Date(value);
        value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
      }
    }
    control.value = value ?? "";
  }
  control.name = key;
  control.required = !optional && !["phone", "created_at"].includes(key);
  if (!optional && key === "phone") label.append(" (необязательно)");
  if (!optional && key === "created_at" && !value) label.append(" (по умолчанию сейчас)");
  label.append(control);
  return label;
}

function fields(keys, defaults = {}) {
  const grid = el("div", "grid");
  for (const key of keys) grid.append(input(key, defaults[key]));
  return grid;
}

function values(grid, onlyChanged = false) {
  const data = {};
  for (const control of grid.querySelectorAll("[name]")) {
    if (onlyChanged && control.value === control.dataset.initial) continue;
    const value = control.value.trim();
    if (!value && control.name === "created_at" && !onlyChanged) continue;
    if (!value && control.name !== "phone") throw new Error("Заполните поле «" + titles[control.name] + "».");
    data[control.name] = control.name === "created_at" ? new Date(value).toISOString() : value || null;
  }
  return data;
}

function display(key, value) {
  if (value === null) return "—";
  if (key === "created_at") return new Date(value).toLocaleString("ru-RU");
  return optionsByKey[key]?.[value] ?? String(value);
}

function dataTable(rows, extra) {
  if (!rows.length) return el("div", "empty", "Записей нет. Измените условия или добавьте запись.");
  const wrap = el("div", "table-wrap");
  const grid = el("table");
  const head = grid.createTHead().insertRow();
  for (const key of columns) head.append(el("th", "", titles[key]));
  head.append(el("th", "", extra ? "Выбрать" : "Действие"));
  const body = grid.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const key of columns) tr.insertCell().textContent = display(key, row[key]);
    tr.insertCell().append(extra ? extra(row) : link("Изменить", booksUrl("/edit") + "&id=" + row.id));
  }
  wrap.append(grid);
  return wrap;
}

async function browse(panel) {
  const form = el("form", "toolbar");
  const filters = el("div", "filters");
  const result = el("div");
  const addFilter = () => {
    const group = el("div", "filter");
    const column = select(Object.fromEntries(columns.map(key => [key, titles[key]])));
    column.setAttribute("aria-label", "Поле фильтра");
    const holder = el("div");
    column.onchange = () => {
      const field = input(column.value, "", true);
      const control = field.lastElementChild;
      if (control.type === "text") control.placeholder = "Точное значение";
      holder.replaceChildren(field);
    };
    column.value = columns.find(key => ["title", "name", "status", "book_id"].includes(key)) || "id";
    column.onchange();
    group.append(column, holder, button("Убрать", () => group.remove(), "text"));
    filters.append(group);
  };
  addFilter();
  const run = async () => {
    const selected = {};
    for (const control of filters.querySelectorAll("[name]")) {
      if (!control.value) continue;
      if (Object.hasOwn(selected, control.name)) throw new Error("Выберите разные поля фильтра.");
      selected[control.name] = control.name === "created_at" ? new Date(control.value).toISOString() : control.value;
    }
    const rows = await operation({action: "select", table, filters: selected});
    result.replaceChildren(el("p", "count", "Найдено записей: " + rows.length), dataTable(rows));
  };
  const actions = el("div", "buttons");
  actions.append(el("button", "primary", "Найти"), button("+ Условие", addFilter),
    button("Сбросить", () => { filters.replaceChildren(); addFilter(); form.requestSubmit(); }, "text"));
  form.append(filters, actions);
  submit(form, run);
  panel.append(form, message, result);
  await run();
}

function repeated(container, title, build) {
  function append() {
    const row = el("fieldset");
    row.append(el("legend", "", title));
    build(row);
    if (container.childElementCount) row.append(button("Убрать", () => row.remove(), "text"));
    container.append(row);
  }
  append();
  return button("+ " + title, append);
}

function add(panel) {
  const keys = columns.filter(key => key !== "id");
  const modes = {rows: "В выбранную таблицу"};
  if (table === "books") modes.linked = "Новый автор и книга";
  if (table === "orders") modes.batch = "Новый покупатель с заказами";
  const mode = select(modes);
  mode.setAttribute("aria-label", "Способ добавления");
  if (mode.options.length > 1) panel.append(mode);
  const form = el("form", "editor");
  panel.append(form);
  function render() {
    const content = el("div");
    let payload;
    form.replaceChildren(content);
    notice("");
    if (mode.value === "rows") {
      const more = repeated(content, "Запись", row => row.append(fields(keys, {stock: 0, quantity: 1})));
      form.append(more);
      payload = () => {
        const rows = Array.from(content.children, row => values(row));
        return rows.length === 1 ? {action: "insert_one", table, data: rows[0]} : {action: "insert_many", table, rows};
      };
    } else if (mode.value === "linked") {
      const author = fields(["name", "country"]);
      const book = fields(["title", "isbn", "price", "stock"], {stock: 0});
      content.append(el("h2", "", "Автор"), author, el("h2", "", "Книга"), book);
      payload = () => ({action: "insert_linked", author: values(author), book: values(book)});
    } else {
      const customer = fields(["name", "email", "phone"]);
      const orders = el("div");
      const more = repeated(orders, "Заказ", order => {
        const items = el("div", "items");
        const addItem = repeated(items, "Позиция", item =>
          item.append(fields(["book_id", "quantity", "unit_price"], {quantity: 1})));
        order.append(input("status"), items, addItem);
      });
      content.append(el("h2", "", "Покупатель"), customer, orders, more);
      payload = () => ({
        action: "insert_order_batch", customer: values(customer),
        orders: Array.from(orders.children, order => ({
          status: order.querySelector("select").value,
          items: Array.from(order.querySelector(".items").children, item => values(item))
        }))
      });
    }
    form.append(message, el("button", "primary save", "Добавить"));
    submit(form, async () => {
      const result = await operation(payload());
      const ids = Array.isArray(result) ? result.map(row => row.id) :
        result.orders ? result.orders.map(order => order.order_id) : [result.book_id ?? result.id];
      render();
      notice("Добавлено записей: " + ids.length + ". ID: " + ids.join(", ") + ".", true);
    });
  }
  mode.onchange = render;
  render();
}

async function edit(panel) {
  const rows = await operation({action: "select", table});
  const chosen = new Set();
  const keys = columns.filter(key => key !== "id");
  const form = el("form", "editor");
  const controls = el("div");
  let changes;
  const save = el("button", "primary save", "Сохранить");
  function showFields() {
    notice("");
    controls.replaceChildren();
    save.hidden = !chosen.size;
    if (!chosen.size) {
      controls.append(el("p", "", "Отметьте одну или несколько строк для изменения."));
      return;
    }
    const ids = Array.from(chosen);
    controls.append(el("h2", "", "Выбрано записей: " + ids.length));
    if (ids.length === 1) {
      const grid = fields(keys, rows.find(row => row.id === ids[0]));
      for (const control of grid.querySelectorAll("[name]")) control.dataset.initial = control.value;
      controls.append(grid);
      changes = () => values(grid, true);
    } else {
      const key = select(Object.fromEntries(keys.map(k => [k, titles[k]])));
      key.setAttribute("aria-label", "Изменяемое поле");
      const field = el("div");
      key.onchange = () => field.replaceChildren(input(key.value));
      key.onchange();
      controls.append(el("p", "", "Выберите общее поле и новое значение для всех отмеченных строк."), key, field);
      changes = () => values(field);
    }
  }
  const grid = dataTable(rows, row => {
    const check = el("input");
    check.type = "checkbox";
    check.setAttribute("aria-label", "Запись " + row.id);
    if (String(row.id) === query.get("id")) {
      check.checked = true;
      chosen.add(row.id);
    }
    check.onchange = () => {
      if (check.checked) chosen.add(row.id);
      else chosen.delete(row.id);
      showFields();
    };
    return check;
  });
  form.append(grid, controls, message, save);
  panel.append(form);
  showFields();
  submit(form, async () => {
    if (!chosen.size) return;
    const updated = changes();
    if (!Object.keys(updated).length) throw new Error("Сначала измените значение поля.");
    const ids = Array.from(chosen);
    if (ids.length > 1 && !confirm("Изменить записи с ID " + ids.join(", ") + "?")) return;
    const target = ids.length === 1 ? {action: "update_one", id: ids[0]} :
      {action: "update_many", column: "id", values: ids};
    const result = await operation({...target, table, changes: updated});
    if (result.length === 0) throw new Error("Запись отсутствует. Обновите страницу.");
    const saved = new Map(result.map(row => [row.id, row]));
    const cells = grid.querySelectorAll("tbody tr");
    rows.forEach((row, i) => {
      if (!saved.has(row.id)) return;
      Object.assign(row, saved.get(row.id));
      columns.forEach((key, j) => { cells[i].cells[j].textContent = display(key, row[key]); });
    });
    showFields();
    notice("Обновлено записей: " + result.length + ".", true);
  });
}

async function start() {
  if (page === "/login") return login();
  session = await request("session");
  header();
  document.title = sections[page] + " — Переплёт";
  if (page === "/home") return home();
  const panel = el("section", "workspace");
  const heading = el("div", "heading");
  heading.append(el("h1", "", sections[page]));
  const validTable = query.getAll("table").length <= 1 &&
    Object.hasOwn(names, table) && Object.hasOwn(session.tables, table);
  const tabs = el("div", "tabs");
  for (const [key, name] of Object.entries(names)) {
    const tab = link(name, page + "?table=" + key);
    if (validTable && key === table) tab.setAttribute("aria-current", "page");
    tabs.append(tab);
  }
  panel.append(heading, tabs, message);
  app.append(panel);
  if (!validTable) {
    notice("Таблица недоступна. Выберите одну из таблиц выше.");
    return;
  }
  if (page === "/browse") heading.append(link("+ Добавить", booksUrl("/add"), "primary"));
  else heading.append(link("К таблице →", booksUrl("/browse")));
  columns = session.tables[table];
  const needed = columns.filter(key => references[key]);
  if (page === "/add" && table === "orders") needed.push("book_id");
  for (const key of needed) {
    const rows = await operation({action: "select", table: references[key]});
    optionsByKey[key] = Object.fromEntries(rows.map(row => [row.id, "#" + row.id + " · " +
      (row.name || row.title || statuses[row.status])]));
  }
  await ({"/browse": browse, "/add": add, "/edit": edit})[page](panel);
}

window.addEventListener("pageshow", event => {
  if (event.persisted) location.reload();
});
start().catch(error => {
  app.append(message);
  notice(error.message);
});
