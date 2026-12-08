# Кіно·Вдвох — як запустити

Сайт складається зі звичайних файлів, збирати нічого не треба. Нижче 4 кроки, приблизно 15 хвилин.

## 1. Встав TMDB token

Відкрий `config.js` у будь-якому текстовому редакторі (Блокнот, VS Code).
Заміни `PASTE_TMDB_READ_ACCESS_TOKEN_HERE` на свій **API Read Access Token** з TMDB (довгий рядок, починається з `eyJ`).
Лапки залиш:

```js
export const TMDB_TOKEN = "eyJhbGciOi...твій_токен...";
```

## 2. Встав правила бази в Firebase

Firebase Console → **Firestore Database** → вкладка **Rules**.
Видали все, що там є, встав увесь вміст файлу `firestore.rules` → **Publish**.

Без цього кроку база або не пускатиме вас (`permission-denied`), або пускатиме всіх підряд.

## 3. Виклади сайт на GitHub Pages (безкоштовно)

1. github.com → **New repository** → назва `kino-u-vdvoh` → **Public** → Create.
2. На сторінці репозиторію: **Add file → Upload files** → перетягни **всі файли й папку `icons`** з цього архіву (не сам архів!) → **Commit changes**.
3. **Settings → Pages** → Source: **Deploy from a branch** → Branch: `main`, папка `/ (root)` → Save.
4. За 1–2 хвилини сайт з'явиться за адресою `https://ТВІЙ_ЛОГІН.github.io/kino-u-vdvoh/`.

## 4. Дозволь цей домен у Firebase Auth

Firebase Console → **Authentication → Settings → Authorized domains → Add domain** → `ТВІЙ_ЛОГІН.github.io`.

Без цього вхід видаватиме помилку `auth/unauthorized-domain`.

## Як почати користуватись

1. Ти реєструєшся → **Створити пару** → отримуєш код з 6 символів.
2. Дівчина реєструється на тому ж сайті → **Приєднатися** → вводить код.
3. Додайте сайт на головний екран:
   - iPhone (Safari): «Поділитися» → «На екран Додому»;
   - Android (Chrome): ⋮ → «Додати на головний екран».

## Що лежить в архіві

| Файл | Що робить |
|---|---|
| `index.html` | Сторінка, яка все підключає |
| `app.js` | Уся логіка: вхід, пара, пошук, списки, оцінки, статистика |
| `style.css` | Вигляд (мобільний + десктоп) |
| `config.js` | Ключі Firebase і TMDB |
| `firestore.rules` | Правила доступу до бази (вставляються в консоль, на сайт не впливають) |
| `manifest.webmanifest`, `icons/` | Щоб сайт ставився на телефон як застосунок |

## Якщо щось не працює

Відкрий DevTools (F12) → вкладки **Console** і **Network**.

- `TMDB 401`: неправильний або не вставлений токен у `config.js`.
- `permission-denied`: не опубліковані правила з `firestore.rules`.
- `auth/unauthorized-domain`: не доданий домен у крок 4.
- `auth/operation-not-allowed`: не увімкнений вхід Email/Password в Authentication.
