// ============================================
// DILIC CLICKER - ВЕРСИЯ 0.0.4 BETA
// ============================================

// ============================================
// АДРЕСА КАРТИНОК ВАЛЮТ
// ============================================
// Картинки лежат в папке assets рядом с игрой. Внешние адреса у части
// игроков блокируются (иконка просто не появлялась), поэтому берём свои файлы,
// а внешний адрес оставляем запасным — на случай, если файл не найдётся.
const GAME_REMOTE_ICONS = {
    dilicks: 'https://i.pinimg.com/736x/df/49/fd/df49fd562d564016dcc4070b5e83c521.jpg',
    money: 'https://avatars.mds.yandex.net/i?id=d2747e92b4fb93d8cee0b3582cb46ea6_l-5332707-images-thumbs&n=13'
};

function gameAssetPath(relativePath) {
    try {
        if (typeof location !== 'undefined' && location.href) {
            return new URL(relativePath, location.href).href;
        }
    } catch (e) { /* остаётся относительный путь */ }
    return relativePath;
}

// Встроенные иконки (currency-icons.js) — основной вариант. На телефоне
// в Telegram WebView файлы из assets и внешние адреса не загружаются,
// поэтому картинка должна быть прямо в коде. Путь к файлу остаётся
// запасным вариантом, если скрипт со встроенными иконками не подключён.
const GAME_LOCAL_ICONS = {
    dilicks: (window.GAME_CURRENCY_ICONS && window.GAME_CURRENCY_ICONS.dilick) || gameAssetPath('assets/dilick.png'),
    money: (window.GAME_CURRENCY_ICONS && window.GAME_CURRENCY_ICONS.money) || gameAssetPath('assets/money.png')
};

// ============================================
// СКРЫТЫЕ ИГРОКИ В ТАБЛИЦЕ ЛИДЕРОВ
// ============================================
// Сюда записывай ID игроков, которых не должно быть видно в топе.
// ID — это ключ игрока в базе (users/<ID>), он же хранится в localStorage
// под именем 'userId'. Скрытые игроки не видны НИКОМУ, включая создателя.
//
// Как добавить ещё одного: допиши его ID новой строкой в массив ниже.
//     '-P2SMujLobiiisghghw7',   // мой аккаунт (админ)
//     '-XXXXXXXXXXXX',          // ещё один игрок
const HIDDEN_LEADERBOARD_IDS = [
    '-P2SMujLobiiisghghw7'   // создатель / админ
];

// Быстрая проверка: скрыт ли игрок
function isHiddenInLeaderboard(id) {
    return HIDDEN_LEADERBOARD_IDS.indexOf(String(id)) !== -1;
}


class ClickerGame {
    constructor() {
        this.userData = null;
        this.autoClickerInterval = null;
        this.playtimeInterval = null;
        this.bubbleFrame = null;
        this.lastBubbleTime = 0;
        this.settings = null;
        this.wheel = null;
        // Мем-коин DMC: состояние узла + подписка Firebase.
        // Узел может жить по одному из путей — читаем все и берём свежайший.
        this.memecoinState = null;
        this.mcPath = null;
        this.mcPaths = ['memecoin', 'events/memecoin'];
        this._mcDbReady = false;
        this._mcBusy = false;
        this.compensationShown = false;
        this.isLoaded = false;
        this.CREATOR_ID = typeof CREATOR_ID !== 'undefined' ? CREATOR_ID : "-OrjRkQiw3TQyxJjMi4i";
        // Хэллоуин-ивент: конфеты за клики и общая копилка
        this.halloweenEventActive = false;
        this.halloweenGoal = 1000000;
        this.questTimerInterval = null;
        this.banTimerInterval = null;
        this.maintenanceTimerInterval = null;
        this.announcementsRef = null;
        this.exchangeFrom = null;
        this._seasonAutoScrolled = false;

        // ===== ОПТИМИЗАЦИЯ: состояние сезонной ленты и UI =====
        this._seasonBarFrame = null;      // rAF-троттлинг прогресс-бара сезона
        this._tiersCache = null;          // кэш узлов ленты сезона (без пересоздания DOM)
        this._tiersStateKey = null;       // ключ состояния: при совпадении лента не трогается
        this._tiersFrame = null;          // rAF для отложенной сборки ленты
        this._tiersRendered = false;
        this._claimingTier = false;       // защита от двойного получения награды
        this._uiCache = {};               // кэш последних значений UI (не пишем в DOM лишний раз)
        this._saveTimer = null;           // батчинг сохранений в Firebase
        this._savePending = false;
        this._saveBound = false;
        this._eventAccum = 0;             // накопление вклада в ивент до отправки в БД
        this._eventFlushTimer = null;

        // Максимум уровней сезонного пропуска. Было 150 — из-за этого лента
        // строила 300 ячеек и 450 картинок, что и грузило мобильные устройства.
        this.MAX_SEASON_LEVEL = 50;
        // Версия сезона. При смене значения игра один раз перезапускает сезон
        // у игрока (см. applySeasonReset) — это защищает откат от перезаписи
        // старой открытой вкладкой.
        this.SEASON_VERSION = 2;
        // Последняя удачно загруженная таблица лидеров: показываем её сразу,
        // пока грузится свежая — база тормозит, и пустой экран раздражает.
        // Копия кладётся ещё и в localStorage, поэтому переживает перезапуск игры.
        this._leaderboardCache = this._loadLeaderboardCache();
        // Сколько игроков не удалось прочитать в последний раз (для пометки)
        this._leaderboardFailed = 0;
        // Признак идущей загрузки: не запускаем две параллельно
        this._leaderboardLoading = false;
        // Вкладка, которую выбрали во время загрузки другой — покажем после
        this._leaderboardPendingType = null;
        // Сколько строк рисуем в списке (остальные остаются в кэше для поиска)
        this.LEADERBOARD_LIMIT = 100;

        this.MONEY_ICON = GAME_LOCAL_ICONS.money; this.MONEY_ICON_REMOTE = GAME_REMOTE_ICONS.money;
        // Картинка дилика. Сначала локальный файл рядом с игрой: внешние
        // адреса у части игроков блокируются, и иконка не отображалась.
        this.DILICKS_ICON_REMOTE = GAME_REMOTE_ICONS.dilicks;
        this.DILICKS_ICON = GAME_LOCAL_ICONS.dilicks;


        // limited: true — скин из ивента/колеса/сезона, его нельзя купить в магазине.
        // По этому флагу работает фильтр «ЛИМИТКИ» в инвентаре.
        this.skinsData = {
            'classic': { name: 'Классический скин', price: 0, image: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', description: 'Стандартный курсор', currency: 'money', multiplier: 1 },
            'neon': { name: 'Неоновый скин', price: 1000, image: 'https://img.freepik.com/premium-photo/neon-style-computer-cursor-arrow-design-vector_1018059-4.jpg?semt=ais_hybrid&w=740', description: 'Яркий неоновый курсор', currency: 'money', multiplier: 1 },
            'monsters_skin': { name: 'Монстр скин', price: 0, image: 'https://static.wikia.nocookie.net/d72429a0-efb9-4e95-bde1-dc811f2bfccf/scale-to-width/755', description: 'Эксклюзивный скин монстра', currency: 'money', multiplier: 1 },
            'dragon_skin': { name: 'Драконий скин', price: 15000, image: 'https://avatars.mds.yandex.net/i?id=78aac0954c4f305798014e687e3d7f1d_l-6327735-images-thumbs&n=13', description: 'Мощный скин дракона', currency: 'dilicks', multiplier: 1 },
            'wheel_dragon_skin': { name: 'Колесный дракон', price: 0, image: 'https://static.wikia.nocookie.net/59310fd4-7c46-4895-930e-6cea7982a142/scale-to-width/755', description: 'Особенный скин дракона (×250)', multiplier: 250, limited: true },
            'uragan_dragon_top3': { name: 'ДИЛИК КОРОЛЬ', price: 0, image: 'https://i.pinimg.com/736x/d3/9b/60/d39b60c70e6abbaf059e4fb5131612e8.jpg', description: '+145 множитель!', multiplier: 145, limited: true },
            'uragan_holo_top10': { name: 'ДИЛИК ЛОРД', price: 0, image: 'https://i.pinimg.com/originals/6b/0c/79/6b0c79aaba43d9d2e3f2e59c98ed98b8.jpg?nii=t', description: '+100 множитель!', multiplier: 100, limited: true },
            'uragan_banana_top50': { name: 'ДИЛИК МАСТЕР', price: 0, image: 'https://masterpiecer-images.s3.yandex.net/89d09a32947511eebe38e6d39d9a42a4:upscaled', description: '+55 множитель!', multiplier: 55, limited: true },
            'uragan_cursor_top100': { name: 'ДИЛИК', price: 0, image: 'https://th.bing.com/th/id/R.5493d8d74a695b06470e70593ca7419c?rik=gB7Dii9D3EP3YQ&pid=ImgRaw&r=0', description: '+15 множитель!', multiplier: 15, limited: true },
            // Скин-призрак из колеса. Картинка — SVG прямо в коде (data URI):
            'wheel_ghost_skin': { name: 'ПРИЗРАК КОЛЕСА', price: 0, image: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="26" fill="#101024"/><circle cx="60" cy="60" r="42" fill="#1c1c38" stroke="#f5f5ff" stroke-width="3"/><text x="60" y="82" font-size="56" text-anchor="middle">👻</text></svg>'), description: 'Скин призрака из колеса (×35)', multiplier: 35, limited: true },
            // Хэллоуинский скин. Картинка — SVG прямо в коде (data URI):
            // внешние файлы и папка assets в Telegram WebView на телефоне не грузятся.
            'halloween_pumpkin': { name: 'ТЫКВЕННЫЙ ДИЛИК', price: 0, image: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="26" fill="#140a1f"/><circle cx="60" cy="64" r="40" fill="#2a1038" stroke="#ff8c1a" stroke-width="3"/><text x="60" y="84" font-size="58" text-anchor="middle">🎃</text></svg>'), description: 'Хэллоуинский скин (×5)', multiplier: 5, limited: true }
        };

        // Цвета скинов: ими красится не только карточка в инвентаре, но и сама
        // платформа кликера на главной (accent — рамка, glow — свечение,
        // tint — заливка карточки).
        this.skinColors = {
            'uragan_dragon_top3': { accent: '#2f9bff', glow: 'rgba(47, 155, 255, 0.55)', tint: 'rgba(47, 155, 255, 0.12)' },
            'uragan_holo_top10': { accent: '#00ffff', glow: 'rgba(0, 255, 255, 0.45)', tint: 'rgba(0, 255, 255, 0.10)' },
            'uragan_banana_top50': { accent: '#ff1744', glow: 'rgba(255, 23, 68, 0.60)', tint: 'rgba(255, 23, 68, 0.12)' },
            'uragan_cursor_top100': { accent: '#c0c0c0', glow: 'rgba(192, 192, 192, 0.40)', tint: 'rgba(192, 192, 192, 0.08)' },
            'wheel_dragon_skin': { accent: '#a855f7', glow: 'rgba(168, 85, 247, 0.60)', tint: 'rgba(168, 85, 247, 0.12)' },
            'wheel_ghost_skin': { accent: '#f5f5ff', glow: 'rgba(245, 245, 255, 0.65)', tint: 'rgba(245, 245, 255, 0.12)' },
            'halloween_pumpkin': { accent: '#ff8c1a', glow: 'rgba(255, 140, 26, 0.60)', tint: 'rgba(255, 140, 26, 0.12)' }
        };

        // Награды хэллоуин-ивента за личные конфеты. Скин выдаётся здесь,
        // а не промокодом: конфеты собираются кликами в ивенте.
        this.halloweenRewards = [
            { at: 5000, type: 'money', value: 50000, label: '50 000 монет' },
            { at: 20000, type: 'dilicks', value: 5000, label: '5 000 диликов' },
            { at: 100000, type: 'money', value: 250000, label: '250 000 монет' },
            { at: 500000, type: 'dilicks', value: 50000, label: '50 000 диликов' },
            { at: 1000000, type: 'skin', skinId: 'halloween_pumpkin', label: 'Скин «Тыквенный дилик» + 100 000 диликов', extraDilicks: 100000 }
        ];

        // Награды за топ-3 по конфетам (общая копилка ивента).
        this.halloweenTopRewards = [
            { place: 1, medal: '🥇', money: 1000000, dilicks: 100000, title: '1 место' },
            { place: 2, medal: '🥈', money: 500000, dilicks: 50000, title: '2 место' },
            { place: 3, medal: '🥉', money: 250000, dilicks: 25000, title: '3 место' }
        ];

        // Фильтр инвентаря: 'all' — все скины, 'limited' — только лимитные.
        this.inventoryFilter = 'all';
        this.shopFilter = 'all';

        // Максимум бустов одного типа в день (покупка в магазине)
        this.MAX_DAILY_BOOST = 10;

        // Конфетный бонус на главной: раз в 4 часа можно забрать 25 конфет.
        this.CANDY_BONUS_AMOUNT = 2500;
        this.CANDY_BONUS_COOLDOWN = 4 * 60 * 60 * 1000;

        this.achievementsData = [
            { id: 'firstClick', name: 'Первый шаг', description: 'Сделайте первый клик', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.clicks >= 1, reward: { money: 100, dilicks: 10 } },
            { id: 'clicker100', name: 'Начинающий кликер', description: 'Сделайте 100 кликов', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.clicks >= 100, reward: { money: 500, dilicks: 50 } },
            { id: 'clicker1000', name: 'Опытный кликер', description: 'Сделайте 1000 кликов', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.clicks >= 1000, reward: { money: 2000, dilicks: 200 } },
            { id: 'clicker10000', name: 'Профессионал', description: 'Сделайте 10000 кликов', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.clicks >= 10000, reward: { money: 10000, dilicks: 1000 } },
            { id: 'clicker100000', name: 'Легенда кликов', description: 'Сделайте 100000 кликов', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.clicks >= 100000, reward: { money: 50000, dilicks: 5000 } },
            { id: 'richMan', name: 'Богач', description: 'Накопите 10000 денег', icon: this.MONEY_ICON, condition: (data) => data.money >= 10000, reward: { money: 0, dilicks: 500 } },
            { id: 'millionaire', name: 'Миллионер', description: 'Накопите 1 000 000 денег', icon: this.MONEY_ICON, condition: (data) => data.money >= 1000000, reward: { money: 0, dilicks: 5000 } },
            { id: 'dilicMaster', name: 'Мастер диликов', description: 'Накопите 5000 диликов', icon: this.DILICKS_ICON, condition: (data) => data.dilicks >= 5000, reward: { money: 5000, dilicks: 0 } },
            { id: 'dilicLord', name: 'Повелитель диликов', description: 'Накопите 50000 диликов', icon: this.DILICKS_ICON, condition: (data) => data.dilicks >= 50000, reward: { money: 25000, dilicks: 5000 } },
            { id: 'skinCollector', name: 'Коллекционер', description: 'Соберите все скины', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.inventory && data.inventory.length >= 10, reward: { money: 35000, dilicks: 0 } },
            { id: 'critMaster', name: 'Повелитель критов', description: 'Увеличьте шанс крита до 50%', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.critChance >= 50, reward: { money: 2000, dilicks: 200 } },
            { id: 'critGod', name: 'Бог критов', description: 'Увеличьте шанс крита до 100%', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.critChance >= 100, reward: { money: 10000, dilicks: 1000 } },
            { id: 'autoClickerMaster', name: 'Автоматизация', description: 'Купите 10 уровней автокликера', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.autoClickerLevel >= 10, reward: { money: 5000, dilicks: 500 } },
            { id: 'autoClickerGod', name: 'Полная автоматизация', description: 'Купите 50 уровней автокликера', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', condition: (data) => data.autoClickerLevel >= 50, reward: { money: 25000, dilicks: 2500 } },
            { id: 'wheelMaster', name: 'Властелин колеса', description: 'Получите особенного скина из колеса фортуны', icon: 'https://static.wikia.nocookie.net/59310fd4-7c46-4895-930e-6cea7982a142/scale-to-width/755', condition: (data) => data.inventory && data.inventory.includes('wheel_dragon_skin'), reward: { money: 10000, dilicks: 5000 } },
            { id: 'uraganKing', name: 'Король урагана', description: 'Получите скин ДИЛИК КОРОЛЬ в ивенте', icon: this.DILICKS_ICON, condition: (data) => data.inventory && data.inventory.includes('uragan_dragon_top3'), reward: { money: 50000, dilicks: 10000 } },
            { id: 'uraganLord', name: 'Повелитель урагана', description: 'Получите скин ДИЛИК ЛОРД в ивенте', icon: this.DILICKS_ICON, condition: (data) => data.inventory && data.inventory.includes('uragan_holo_top10'), reward: { money: 25000, dilicks: 5000 } },
            { id: 'halloweenKing', name: 'Повелитель тыкв', description: 'Получите хэллоуинский скин ТЫКВЕННЫЙ ДИЛИК', icon: this.DILICKS_ICON, condition: (data) => data.inventory && data.inventory.includes('halloween_pumpkin'), reward: { money: 10000, dilicks: 1000 } }
        ];

        this.promocodesData = {
            'WELCOME': { code: 'WELCOME', reward: { money: 500, dilicks: 100 }, description: 'Приветственный бонус', maxActivations: 1, expiryDate: null },
            'DILICKS100': { code: 'DILICKS100', reward: { money: 0, dilicks: 100 }, description: '100 диликов в подарок', maxActivations: 1, expiryDate: null },
            'MONEY1000': { code: 'MONEY1000', reward: { money: 1000, dilicks: 0 }, description: '1000 монет', maxActivations: 1, expiryDate: null },
            'CLICKER2024': { code: 'CLICKER2024', reward: { money: 500, dilicks: 50 }, description: 'Новогодний промокод', maxActivations: 1, expiryDate: new Date('2024-12-31').getTime() },
            'SUPERBONUS': { code: 'SUPERBONUS', reward: { money: 2000, dilicks: 200 }, description: 'Супер бонус', maxActivations: 1, expiryDate: null },
            'NEONLOVER': { code: 'NEONLOVER', reward: { money: 1500, dilicks: 150 }, description: 'Для любителей неона', maxActivations: 1, expiryDate: null },
            'MONSTERS-SKIN': { code: 'MONSTERS-SKIN', reward: { money: 0, dilicks: 0, skin: 'monsters_skin' }, description: 'Скин монстра в подарок!', maxActivations: 1, expiryDate: null },
            'DRAGON-SKIN': { code: 'DRAGON-SKIN', reward: { money: 0, dilicks: 0, skin: 'dragon_skin' }, description: 'Скин дракона в подарок!', maxActivations: 1, expiryDate: null },
            'URAGAN100': { code: 'URAGAN100', reward: { money: 0, dilicks: 1000 }, description: '1000 диликов для урагана!', maxActivations: 1, expiryDate: null }
        };
        // ===== РЕТЕНШЕН-КОНСТАНТЫ =====
        this.STREAK_DAYS_PER_WEEK = 7;                   // дней в одной неделе стрика
        this.STREAK_WEEK_MULT = 2;                   // награды недели ×2 каждую новую неделю
        this.WEEKLY_STREAK_DAYS = this.STREAK_DAYS_PER_WEEK; // совместимость старых ссылок
        this.OFFLINE_CAP_MS = 8 * 60 * 60 * 1000;  // 8 часов накопления
        this.OFFLINE_MIN_MS = 5000;                 // 5 секунд минимум (показывать модалку и при коротком выходе)
        this.OFFLINE_EFFICIENCY = 0.3;                  // 30% скорости автокликера
        this.DAILY_QUEST_COUNT = 3;
        this.PRESTIGE_RESET_COST = 1000000;              // монет для сброса
        this.PRESTIGE_BONUS = 0.10;                 // +10% за ранг навсегда
        this.REFERRAL_BONUS = { money: 5000, dilicks: 500 };
        // Каталог доната. price в рублях. id — ключ для verifyPayment.
        this.DONATE_ITEMS = [
            { id: 'pack_small', name: 'Голос поддержки', price: 100, reward: { dilicks: 2000 }, desc: '2 000 диликов' },
            { id: 'pack_medium', name: 'Щедрая рука', price: 300, reward: { dilicks: 8000 }, desc: '8 000 диликов' },
            { id: 'pack_large', name: 'Патрон Dilic Team', price: 1000, reward: { dilicks: 30000, premiumPass: true }, desc: '30 000 диликов + премиум-пропуск' },
            { id: 'skin_support', name: 'Скин «Патрон»', price: 500, reward: { skin: 'patron_skin' }, desc: 'Лимитный скин ×10 + 5 000 диликов' },
            { id: 'skip_month', name: 'Скип на месяц', price: 200, reward: { wheelSkip: true }, desc: 'Пропуск анимации колеса на 30 дней' }
        ];
        this.init();
    }

    // Красит платформу кликера в цвет надетого скина.
    // Цвета нет — снимаем тему, остаётся обычное оформление.
    applySkinTheme(skinId) {
        const color = this.skinColors && this.skinColors[skinId];
        const card = document.getElementById('clickerCard');
        [card, this.clickButton].forEach((el) => {
            if (!el) return;
            if (color) {
                el.style.setProperty('--skin-accent', color.accent);
                el.style.setProperty('--skin-glow', color.glow);
                el.style.setProperty('--skin-tint', color.tint);
                el.classList.add('skin-themed');
            } else {
                el.classList.remove('skin-themed');
                el.style.removeProperty('--skin-accent');
                el.style.removeProperty('--skin-glow');
                el.style.removeProperty('--skin-tint');
            }
        });
    }

    getSkinMultiplier(skinId) {
        const multipliers = {
            'uragan_dragon_top3': 145,
            'uragan_holo_top10': 100,
            'uragan_banana_top50': 55,
            'uragan_cursor_top100': 15,
            'wheel_dragon_skin': 250,
            'wheel_ghost_skin': 35,
            'halloween_pumpkin': 5
        };
        return multipliers[skinId] || 1;
    }

    showToast(message, type = 'info') {
        // Убираем все прежние уведомления (в т.ч. скрытые после анимации),
        // чтобы под новым не оставалось старого.
        document.querySelectorAll('.toast-notification').forEach(t => t.remove());
        const useV2 = !!(this.userData && this.userData.settings && this.userData.settings.toastV2);
        const toast = document.createElement('div');
        toast.className = `toast-notification ${type}${useV2 ? ' toast-v2' : ''}`;
        toast.innerHTML = message;
        document.body.appendChild(toast);
        setTimeout(() => toast.classList.add('show'), 10);
        // V2: стартует узкой «капелькой» и плавно растекается от центра
        // в обе стороны до нужной длины (transform-origin:50% в CSS).
        if (useV2) {
            toast.style.transform = 'translateX(-50%) translateY(100px) scaleX(0.08)';
            requestAnimationFrame(() => {
                toast.style.transition = 'transform 0.65s cubic-bezier(0.22, 1.2, 0.36, 1)';
                toast.style.transform = 'translateX(-50%) translateY(0) scaleX(1)';
            });
        }
        setTimeout(() => {
            // Уход: не сжимаемся обратно — просто уезжаем вниз.
            if (useV2) {
                toast.style.transition = 'transform 0.3s ease-in, opacity 0.3s ease-in';
                toast.style.transform = 'translateX(-50%) translateY(100px) scaleX(1)';
                toast.style.opacity = '0';
            }
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 400);
        }, 3000);
    }

    showLoader(show) {
        let loader = document.getElementById('globalLoader');
        if (show) {
            if (!loader) {
                loader = document.createElement('div');
                loader.id = 'globalLoader';
                loader.style.cssText = `position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.85);backdrop-filter:blur(15px);z-index:99999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:20px;transition:opacity 0.3s;`;
                loader.innerHTML = `<div style="width:70px;height:70px;border:4px solid rgba(255,215,0,0.2);border-top:4px solid gold;border-radius:50%;animation:spin 1s linear infinite;"></div><p style="color:gold;font-size:1.2rem;">Загрузка...</p><style>@keyframes spin{0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}</style>`;
                document.body.appendChild(loader);
            }
            loader.style.opacity = '1';
            loader.style.visibility = 'visible';
        } else if (loader) {
            loader.style.opacity = '0';
            setTimeout(() => { if (loader && loader.parentNode) loader.remove(); }, 300);
        }
    }

    initBanListener() {
        const userId = localStorage.getItem('userId');
        if (!userId) return;
        const banRef = firebase.database().ref('ban/' + userId);
        banRef.on('value', (snapshot) => {
            const banData = snapshot.val();
            if (this.banTimerInterval) clearInterval(this.banTimerInterval);
            if (banData && banData.active === true) {
                if (!banData.isPermanent && banData.endTime && banData.endTime < Date.now()) {
                    banRef.remove();
                    this.hideBanScreen();
                    return;
                }
                this.showBanScreen(banData.reason, banData.endTime, banData.isPermanent);
                if (!banData.isPermanent && banData.endTime) {
                    this.banTimerInterval = setInterval(() => {
                        if (Date.now() >= banData.endTime) {
                            banRef.remove();
                            this.hideBanScreen();
                            clearInterval(this.banTimerInterval);
                        } else {
                            this.updateBanTimer(banData.endTime);
                        }
                    }, 1000);
                }
            } else {
                this.hideBanScreen();
            }
        });
    }

    async checkBanStatus() {
        const userId = localStorage.getItem('userId');
        if (!userId) return { isBanned: false };
        try {
            const snapshot = await firebase.database().ref('ban/' + userId).once('value');
            const banData = snapshot.val();
            if (banData && banData.active === true) {
                if (!banData.isPermanent && banData.endTime && banData.endTime < Date.now()) {
                    await firebase.database().ref('ban/' + userId).remove();
                    return { isBanned: false };
                }
                return { isBanned: true, reason: banData.reason || 'Нарушение правил', endTime: banData.endTime, isPermanent: banData.isPermanent };
            }
            return { isBanned: false };
        } catch (error) {
            console.error('Ошибка проверки бана:', error);
            return { isBanned: false };
        }
    }

    showBanScreen(reason, endTime, isPermanent) {
        const banOverlay = document.getElementById('banOverlay');
        const banReasonText = document.getElementById('banReasonText');
        const banTimerDisplay = document.getElementById('banTimerDisplay');
        if (!banOverlay) return;
        banReasonText.textContent = reason || 'Вы были забанены за нарушение правил';
        if (!isPermanent && endTime) {
            banTimerDisplay.style.display = 'block';
            this.updateBanTimer(endTime);
        } else {
            banTimerDisplay.style.display = 'none';
        }
        banOverlay.style.display = 'flex';
        document.querySelectorAll('.game-container, .glass-nav, .content, .click-btn').forEach(el => {
            if (el) el.style.pointerEvents = 'none';
        });
    }

    hideBanScreen() {
        const banOverlay = document.getElementById('banOverlay');
        if (banOverlay) banOverlay.style.display = 'none';
        document.querySelectorAll('.game-container, .glass-nav, .content, .click-btn').forEach(el => {
            if (el) el.style.pointerEvents = '';
        });
    }

    updateBanTimer(endTime) {
        const banTimerDisplay = document.getElementById('banTimerDisplay');
        if (!banTimerDisplay) return;
        const remaining = Math.max(0, endTime - Date.now());
        if (remaining <= 0) return;
        const days = Math.floor(remaining / (1000 * 60 * 60 * 24));
        const hours = Math.floor((remaining % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((remaining % (1000 * 60)) / 1000);
        if (days > 0) {
            banTimerDisplay.textContent = `Бан истекает через: ${days}д ${hours}ч ${minutes}м ${seconds}с`;
        } else {
            banTimerDisplay.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        }
    }

    loadGlobalAnnouncements() {
        const container = document.getElementById('globalAnnouncements');
        if (!container) return;
        const getClosedAnnouncements = () => JSON.parse(localStorage.getItem('closedAnnouncements') || '[]');
        const saveClosedAnnouncements = (closed) => localStorage.setItem('closedAnnouncements', JSON.stringify(closed));
        this.announcementsRef = firebase.database().ref('announcements');
        this.announcementsRef.on('value', (snapshot) => {
            const announcements = snapshot.val();
            const closedAnnouncements = getClosedAnnouncements();
            if (!announcements) { container.innerHTML = ''; return; }
            const sorted = Object.entries(announcements).sort((a, b) => {
                if (a[1].isPinned && !b[1].isPinned) return -1;
                if (!a[1].isPinned && b[1].isPinned) return 1;
                return (b[1].timestamp || 0) - (a[1].timestamp || 0);
            });
            container.innerHTML = '';
            for (const [id, ann] of sorted) {
                if (closedAnnouncements.includes(id)) continue;
                const card = document.createElement('div');
                card.className = 'announcement-card liquid-glass';
                card.innerHTML = `<div class="announcement-text">${ann.text}<div class="announcement-date">${ann.date || ''}</div></div><button class="announcement-close liquid-glass" data-id="${id}">✕</button>`;
                const closeBtn = card.querySelector('.announcement-close');
                closeBtn.addEventListener('click', () => {
                    card.style.animation = 'announcementSlideDown 0.3s reverse';
                    setTimeout(() => card.remove(), 300);
                    const closed = getClosedAnnouncements();
                    closed.push(id);
                    saveClosedAnnouncements(closed);
                });
                container.appendChild(card);
            }
        });
    }

    initMaintenanceListener() {
        const maintRef = firebase.database().ref('maintenance');
        maintRef.on('value', (snapshot) => {
            const data = snapshot.val();
            const techWorkOverlay = document.getElementById('techWorkOverlay');
            const updateOverlay = document.getElementById('updateOverlay');
            const techWorkTimer = document.getElementById('techWorkTimer');
            const updateTimer = document.getElementById('updateTimer');
            const techWorkProgressBar = document.getElementById('techWorkProgressBar');
            const updateProgressBar = document.getElementById('updateProgressBar');
            if (!techWorkOverlay || !updateOverlay) return;
            if (this.maintenanceTimerInterval) clearInterval(this.maintenanceTimerInterval);
            techWorkOverlay.style.display = 'none';
            updateOverlay.style.display = 'none';
            // Админу блокирующие экраны не показываем — только мини-плашка
            if (isCreatorUser()) {
                renderAdminMaintenanceBadge(data);
                return;
            }
            if (data && data.active === true) {
                if (data.type === 'timer' && data.endTime) {
                    updateOverlay.style.display = 'flex';
                    const updateTimerDisplay = () => {
                        const remaining = Math.max(0, data.endTime - Date.now());
                        if (remaining <= 0) {
                            updateOverlay.style.display = 'none';
                            if (this.maintenanceTimerInterval) clearInterval(this.maintenanceTimerInterval);
                            return;
                        }
                        const totalSeconds = Math.floor(remaining / 1000);
                        const hours = Math.floor(totalSeconds / 3600);
                        const minutes = Math.floor((totalSeconds % 3600) / 60);
                        const seconds = totalSeconds % 60;
                        if (updateTimer) {
                            updateTimer.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
                            updateTimer.style.display = 'block';
                        }
                        if (updateProgressBar) {
                            const totalDuration = data.duration || 3600;
                            const progress = ((totalDuration - totalSeconds) / totalDuration) * 100;
                            updateProgressBar.style.width = Math.max(0, Math.min(100, progress)) + '%';
                        }
                    };
                    updateTimerDisplay();
                    this.maintenanceTimerInterval = setInterval(updateTimerDisplay, 1000);
                } else {
                    techWorkOverlay.style.display = 'flex';
                    if (data.endTime) {
                        if (techWorkTimer) techWorkTimer.style.display = 'block';
                        if (techWorkProgressBar) techWorkProgressBar.style.width = '100%';
                        const updateTechTimer = () => {
                            const remaining = Math.max(0, data.endTime - Date.now());
                            if (remaining <= 0) {
                                techWorkOverlay.style.display = 'none';
                                if (this.maintenanceTimerInterval) clearInterval(this.maintenanceTimerInterval);
                                return;
                            }
                            const totalSeconds = Math.floor(remaining / 1000);
                            const hours = Math.floor(totalSeconds / 3600);
                            const minutes = Math.floor((totalSeconds % 3600) / 60);
                            const seconds = totalSeconds % 60;
                            if (techWorkTimer) techWorkTimer.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
                            if (techWorkProgressBar) {
                                const totalDuration = data.duration || 3600;
                                const progress = ((totalDuration - totalSeconds) / totalDuration) * 100;
                                techWorkProgressBar.style.width = Math.max(0, Math.min(100, progress)) + '%';
                            }
                        };
                        updateTechTimer();
                        this.maintenanceTimerInterval = setInterval(updateTechTimer, 1000);
                    } else {
                        if (techWorkTimer) techWorkTimer.style.display = 'none';
                        if (techWorkProgressBar) techWorkProgressBar.style.width = '0%';
                    }
                }
            }
        });
    }

    checkPerformanceMode() {
        const isSlowDevice = () => {
            const ua = navigator.userAgent.toLowerCase();
            const isMobile = /android|webos|iphone|ipad|ipod|blackberry|windows phone/i.test(ua);
            const memory = navigator.deviceMemory;
            const cores = navigator.hardwareConcurrency;
            // ВАЖНО: memory === undefined на iOS Safari и в старых браузерах.
            // Раньше `undefined < 4` давало false-срабатывание только случайно,
            // поэтому проверяем наличие значения явно.
            const lowMemory = typeof memory === 'number' && memory > 0 && memory < 4;
            const lowCores = typeof cores === 'number' && cores > 0 && cores < 4;
            return isMobile && (lowMemory || lowCores);
        };
        const performanceMode = this.userData.settings?.performanceMode || isSlowDevice();
        if (performanceMode) {
            document.body.classList.add('no-liquid-animations');
            if (this.userData.settings) this.userData.settings.performanceMode = true;
            this.saveGame();
        } else {
            document.body.classList.remove('no-liquid-animations');
        }
        const perfCheckbox = document.getElementById('performanceMode');
        if (perfCheckbox) {
            perfCheckbox.checked = performanceMode;
            if (window.syncLiquidToggles) window.syncLiquidToggles();

            perfCheckbox.addEventListener('change', (e) => {
                if (e.target.checked) {
                    document.body.classList.add('no-liquid-animations');
                    this.userData.settings.performanceMode = true;
                    this.showToast('🎮 Режим экономии включен', 'success');
                } else {
                    document.body.classList.remove('no-liquid-animations');
                    this.userData.settings.performanceMode = false;
                    this.showToast('★ Анимации включены', 'success');
                }
                this.saveGame();
            });
        }
    }

    // ===== SCHEMA MIGRATIONS =====
    // Все новые поля для daily/streak/quests/offline/prestige/referral/donate
    // инициализируются здесь один раз при первом входе после обновления игры.
    applyDailyMigrations() {
        // Ежедневный стрик
        if (!this.userData.dailyStreak) this.userData.dailyStreak = { lastClaimDate: 0, currentStreak: 0, maxStreak: 0 };
        // Стрик подряд (дни 1, 2, 3 ... без предела). Пропуск дня — сброс на 1.
        if (!this.userData.weeklyStreak || this.userData.weeklyStreak.currentStreak === undefined) {
            this.userData.weeklyStreak = { currentStreak: 0, maxStreak: 0, claimed: [], lastClaimDate: 0 };
        }
        // Оффлайн-доход
        if (this.userData.lastActiveTime === undefined) this.userData.lastActiveTime = Date.now();
        // Ежедневные квесты
        if (!this.userData.dailyQuests) this.userData.dailyQuests = { lastReset: 0, quests: [] };
        // Престиж
        if (this.userData.prestigeRank === undefined) this.userData.prestigeRank = 0;
        if (this.userData.prestigeMultiplier === undefined) this.userData.prestigeMultiplier = 1;
        // Реферал
        if (this.userData.referredBy === undefined) this.userData.referredBy = null;
        if (!Array.isArray(this.userData.referralCodes)) this.userData.referralCodes = [];
        // Донат
        if (!Array.isArray(this.userData.donatePurchases)) this.userData.donatePurchases = [];
        if (this.userData.donateCurrency === undefined) this.userData.donateCurrency = 0;
        // Кооп-цель
        if (this.userData.coopWeekStart === undefined) this.userData.coopWeekStart = 0;
        if (this.userData.coopContribution === undefined) this.userData.coopContribution = 0;
    }

    // Возвращает 'YYYY-MM-DD' в локальной таймзоне
    todayKey() {
        const d = new Date();
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    // ===== ЯДРО ВОЗВРАТА: стрик + оффлайн =====

    // Проверить и начислить оффлайн-доход. Вызывается один раз при загрузке профиля.
    applyOfflineEarnings() {
        if (!this.userData.lastActiveTime) return;
        const now = Date.now();
        const elapsed = Math.min(now - this.userData.lastActiveTime, this.OFFLINE_CAP_MS);
        if (elapsed < this.OFFLINE_MIN_MS) { this.userData.lastActiveTime = now; return; }
        // Доход = автокликер (если есть) + пассивный доход от престижа
        const autoRate = this.userData.autoClickerLevel > 0 ? this.getAutoClickerRate() : 0;
        const offlineMoney = Math.floor(autoRate * (elapsed / 1000) * this.OFFLINE_EFFICIENCY * this.getPrestigeMultiplier());
        if (offlineMoney > 0) {
            this.userData.money += offlineMoney;
            this.userData.lastActiveTime = now;
            this._offlinePending = offlineMoney;
        } else {
            this.userData.lastActiveTime = now;
        }
    }

    // ===== СТРИК: дни подряд (1→7). Пропустил день — стрик начинается заново. =====

    renderStreakCard() {
        this.renderWeeklyStreakTrack();
    }

    getWeeklyStreak() {
        if (!this.userData.weeklyStreak) {
            this.userData.weeklyStreak = { currentStreak: 0, maxStreak: 0, claimed: [], lastClaimDate: 0 };
        }
        const ws = this.userData.weeklyStreak;
        if (!Array.isArray(ws.claimed)) ws.claimed = [];
        return ws;
    }

    // Продвинуть стрик при загрузке/проверке. Вызывается каждый раз при рендере.
    advanceStreakOnVisit() {
        const ws = this.getWeeklyStreak();
        const today = this.todayKey();
        if (ws.lastClaimDate === today) return;          // сегодня уже отмечали
        const y = new Date(Date.now() - 86400000);
        const yk = y.getFullYear() + '-' + String(y.getMonth() + 1).padStart(2, '0') + '-' + String(y.getDate()).padStart(2, '0');
        if (ws.lastClaimDate === yk) {
            // заходил вчера — стрик продолжается без потолка
            ws.currentStreak += 1;
        } else {
            // пропуск дня — стрик начинается заново с первого дня
            ws.currentStreak = 1;
            ws.claimed = [];
        }
        ws.lastClaimDate = today;
        if (ws.currentStreak > ws.maxStreak) ws.maxStreak = ws.currentStreak;
        this.saveGame(true);
    }

    // Награда за день стрика (растёт каждую неделю ×2, без потолка)
    getStreakReward(streakDay) {
        const base = [
            { money: 500, dilicks: 50, label: '500 монет + 50 диликов' },
            { money: 1000, dilicks: 100, label: '1 000 монет + 100 диликов' },
            { money: 2000, dilicks: 200, label: '2 000 монет + 200 диликов' },
            { money: 4000, dilicks: 400, label: '4 000 монет + 400 диликов' },
            { money: 8000, dilicks: 800, label: '8 000 монет + 800 диликов' },
            { money: 15000, dilicks: 1500, label: '15 000 монет + 1 500 диликов' },
            { money: 30000, dilicks: 3000, label: '30 000 монет + 3 000 диликов' }
        ];
        const dayInWeek = ((streakDay - 1) % this.STREAK_DAYS_PER_WEEK);
        const week = Math.floor((streakDay - 1) / this.STREAK_DAYS_PER_WEEK) + 1;
        const mult = Math.pow(this.STREAK_WEEK_MULT, week - 1);
        const b = base[dayInWeek];
        return {
            money: b.money * mult,
            dilicks: b.dilicks * mult,
            label: b.label + ` (×${mult})`
        };
    }

    claimStreakDay(day) {
        this.advanceStreakOnVisit();
        const ws = this.getWeeklyStreak();
        if (day > ws.currentStreak) { this.showToast('🔒 Сначала дойди до этого дня', 'error'); return; }
        if (ws.claimed.includes(day)) { this.showToast('✔ Уже получено', 'info'); return; }
        const reward = this.getStreakReward(day);
        this.userData.money += reward.money;
        this.userData.dilicks += reward.dilicks;
        ws.claimed.push(day);
        this.saveGame(true);
        this.updateUI();
        this.showToast(`🔥 День ${day}: ${reward.label}!`, 'success');
        if (navigator.vibrate) navigator.vibrate([50, 50, 100]);
        this.renderWeeklyStreakTrack();
    }

    renderWeeklyStreakTrack() {
        const container = document.getElementById('weeklyStreakTrack');
        if (!container || !this.userData) return;
        this.advanceStreakOnVisit();
        const ws = this.getWeeklyStreak();
        const cur = ws.currentStreak;

        // Определяем текущую неделю и первый день в ней
        const week = Math.floor((cur - 1) / this.STREAK_DAYS_PER_WEEK) + 1;
        const weekStart = (week - 1) * this.STREAK_DAYS_PER_WEEK + 1;
        const weekEnd = weekStart + this.STREAK_DAYS_PER_WEEK - 1;

        // Прогресс внутри текущей недели: забрано / 7
        const claimedThisWeek = ws.claimed.filter(d => d >= weekStart && d <= weekEnd).length;
        const progFill = document.getElementById('weeklyStreakProgress');
        if (progFill) progFill.style.width = (claimedThisWeek / this.STREAK_DAYS_PER_WEEK * 100) + '%';

        // Счётчик: «День X · Нед. Y»
        const countEl = document.getElementById('weeklyStreakCount');
        if (countEl) countEl.textContent = `День ${cur} · Нед. ${week}`;

        container.innerHTML = '';
        for (let d = weekStart; d <= weekEnd; d++) {
            const reward = this.getStreakReward(d);
            const claimed = ws.claimed.includes(d);
            const available = d === cur && !claimed;
            const locked = d > cur;

            const col = document.createElement('div');
            col.className = 'weekly-tier-column'
                + (d === cur ? ' current' : '')
                + (claimed ? ' claimed' : '')
                + (available ? ' available' : '')
                + (locked ? ' locked' : '');

            const badge = document.createElement('div');
            badge.className = 'weekly-tier-badge';
            badge.textContent = d;
            col.appendChild(badge);

            const cell = document.createElement('div');
            cell.className = 'weekly-tier-cell liquid-glass';
            const icon = document.createElement('img');
            icon.className = 'weekly-tier-icon';
            icon.src = this.MONEY_ICON;
            icon.alt = '';
            icon.draggable = false;
            cell.appendChild(icon);
            const val = document.createElement('div');
            val.className = 'weekly-tier-value';
            val.textContent = this.formatNumber(reward.money);
            cell.appendChild(val);
            const dil = document.createElement('div');
            dil.className = 'weekly-tier-dilicks';
            dil.textContent = '+' + this.formatNumber(reward.dilicks);
            cell.appendChild(dil);

            if (claimed) {
                const mark = document.createElement('span');
                mark.className = 'weekly-tier-mark claimed';
                mark.textContent = '✔';
                cell.appendChild(mark);
            } else if (locked) {
                const mark = document.createElement('span');
                mark.className = 'weekly-tier-mark locked';
                mark.textContent = '🔒';
                cell.appendChild(mark);
            } else {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'weekly-tier-claim-btn liquid-glass';
                btn.textContent = 'ЗАБРАТЬ';
                btn.addEventListener('click', () => this.claimStreakDay(d));
                cell.appendChild(btn);
            }

            col.appendChild(cell);
            container.appendChild(col);
        }

        this.updateStreakBadges(cur);
    }

    // Бейдж стрика рядом с ником (в шапке и в профиле)
    updateStreakBadges(cur) {
        if (cur === undefined) cur = (this.userData && this.userData.weeklyStreak) ? (this.userData.weeklyStreak.currentStreak || 0) : 0;
        const text = '🔥: ' + cur;
        const header = document.getElementById('headerStreakBadge');
        if (header) header.textContent = text;
        const profile = document.getElementById('profileStreakBadge');
        if (profile) profile.textContent = text;
    }

    // ===== ОФФЛАЙН-ДОХОД: показываем модалкой сразу при загрузке =====
    renderOfflineCard() {
        const earned = this._offlinePending || 0;
        if (earned <= 0) return;
        this.showOfflineModal(earned);
    }

    showOfflineModal(earned) {
        const modal = document.getElementById('offlineModal');
        const body = document.getElementById('offlineModalBody');
        if (!modal || !body) return;
        body.innerHTML = `
            <div class="offline-modal-icon">💤</div>
            <div class="offline-modal-title">С возвращением!</div>
            <div class="offline-modal-text">Пока тебя не было, автокликер принёс</div>
            <div class="offline-modal-amount">${this.formatNumber(earned)} <img src="${this.MONEY_ICON}" class="offline-modal-coin" alt=""></div>
            <button class="offline-claim-btn liquid-glass" id="claimOfflineBtn">ЗАБРАТЬ</button>
        `;
        modal.classList.add('active');
        const btn = document.getElementById('claimOfflineBtn');
        if (btn) btn.addEventListener('click', () => {
            this.showToast(`dilic+${this.formatNumber(earned)} монет из оффлайна!`, 'success');
            this._offlinePending = 0;
            this.closeOfflineModal();
            this.updateUI();
        });
    }

    closeOfflineModal() {
        const modal = document.getElementById('offlineModal');
        if (modal) modal.classList.remove('active');
    }

    // ===== МЕТА-ПРОГРЕССИЯ: ПРЕСТИЖ =====

    // Постоянный множитель дохода, растёт с рангом престижа (+10% за ранг навсегда)
    getPrestigeMultiplier() {
        return 1 + (this.userData.prestigeRank || 0) * this.PRESTIGE_BONUS;
    }

    // Можно ли совершить престиж: хватает ли монет на сброс
    canPrestige() {
        return this.userData.money >= this.PRESTIGE_RESET_COST;
    }

    // Совершить престиж: сбросить прогресс (деньги + апгрейды), поднять ранг.
    // НЕ трогаются: дилики, клики, скины, ивенты, стрик/квесты, сам ранг престижа.
    doPrestige() {
        if (!this.canPrestige()) {
            this.showToast(`❌ Для престижа нужно ${this.formatNumber(this.PRESTIGE_RESET_COST)} монет`, 'error');
            return;
        }
        this.userData.prestigeRank = (this.userData.prestigeRank || 0) + 1;
        this.userData.prestigeMultiplier = this.getPrestigeMultiplier();
        // Сброс экономического прогресса
        this.userData.money = 0;
        this.userData.clickPower = 1;
        this.userData.autoClickerLevel = 0;
        this.userData.critChance = 0;
        this.userData.rechargeBonus = 0;
        this.userData.clickerMastery = 0;
        this.userData.eventBooster = 0;
        this.userData.moneyBoostEnd = 0;
        if (typeof this.restartAutoClicker === 'function') this.restartAutoClicker();
        this._uiCache = {};
        this.showToast(`★ Престиж ${this.userData.prestigeRank}! Постоянный бонус: +${Math.round(this.userData.prestigeRank * this.PRESTIGE_BONUS * 100)}% к монетам`, 'success');
        this.renderUpgrades();
        this.closePrestigeModal();
        this.updateUI();
        this.saveGame(true);
    }

    renderPrestigeCard() {
        // Совместимость со старым вызовом — просто перерисовываем модалку если она открыта
        const modal = document.getElementById('prestigeModal');
        if (modal && modal.classList.contains('active')) this.renderPrestigeModal();
    }

    openPrestigeModal() {
        const modal = document.getElementById('prestigeModal');
        if (!modal) return;
        this.renderPrestigeModal();
        modal.classList.add('active');
    }

    closePrestigeModal() {
        const modal = document.getElementById('prestigeModal');
        if (modal) modal.classList.remove('active');
    }

    // Короткий формат стоимости престижа: 1 000 000 → «1M» + иконка монеты
    prestigeCostHtml() {
        return `1M <img src="${this.MONEY_ICON}" class="prestige-cost-coin" alt="">`;
    }

    renderPrestigeModal() {
        const el = document.getElementById('prestigeModalBody');
        if (!el) return;
        const rank = this.userData.prestigeRank || 0;
        const bonus = Math.round(rank * this.PRESTIGE_BONUS * 100);
        const ready = this.canPrestige();
        el.innerHTML = `
            <div class="prestige-rank-info">Текущий ранг: <strong>Ранг ${rank}</strong></div>
            <div class="prestige-bonus">${rank > 0 ? `Постоянный бонус: <strong>+${bonus}%</strong> к монетам навсегда` : 'Ещё нет престижа'}</div>
            <div class="prestige-note">Сбросить деньги и улучшения, чтобы получить <strong>+${Math.round(this.PRESTIGE_BONUS * 100)}%</strong> к доходу навсегда. Дилики, скины и прогресс ивентов останутся.</div>
            <button class="prestige-do-btn liquid-glass ${ready ? '' : 'locked'}" id="doPrestigeBtn" ${ready ? '' : 'disabled'}>
                ${ready ? `СОВЕРШИТЬ ЗА ${this.prestigeCostHtml()}` : `Нужно ${this.prestigeCostHtml()} (сейчас ${this.formatNumber(Math.floor(this.userData.money))} <img src="${this.MONEY_ICON}" class="prestige-cost-coin" alt="">)`}
            </button>
        `;
        const btn = document.getElementById('doPrestigeBtn');
        if (btn && ready) btn.addEventListener('click', () => this.doPrestige());
    }

    // Обновить состояние кнопки престижа при изменении монет (без полной перерисовки)
    _updatePrestigeButtonState() {
        const btn = document.getElementById('doPrestigeBtn');
        if (!btn) return;
        const ready = this.canPrestige();
        if (ready) {
            btn.classList.remove('locked');
            btn.disabled = false;
            btn.innerHTML = `СОВЕРШИТЬ ЗА ${this.prestigeCostHtml()}`;
        } else {
            btn.classList.add('locked');
            btn.disabled = true;
            btn.innerHTML = `Нужно ${this.prestigeCostHtml()}`;
        }
    }

    // ===== ПЕРС И ВКЛАДКИ =====

    decorateRetentionTabs() {
        const ws = this.userData.weeklyStreak || {};
        // Бейдж если есть незабранный текущий день стрика
        const streakPending = (ws.currentStreak || 0) > 0 && !(ws.claimed || []).includes(ws.currentStreak);
        document.querySelectorAll('.nav-btn').forEach(btn => {
            const tab = btn.dataset.tab;
            let badge = btn.querySelector('.tab-badge');
            if (!badge) { badge = document.createElement('span'); badge.className = 'tab-badge'; btn.appendChild(badge); }
            if (tab === 'streak' && streakPending) badge.textContent = '🔥';
            else badge.textContent = '';
        });
    }

    // ===== НАСТРОЙКИ =====

    // ===== ИВЕНТЫ =====

    async init() {
        const userId = localStorage.getItem('userId');
        const currentUser = localStorage.getItem('currentUser');
        if (!userId || !currentUser) { window.location.href = 'register.html'; return; }
        const banCheck = await this.checkBanStatus();
        if (banCheck.isBanned) this.showBanScreen(banCheck.reason, banCheck.endTime, banCheck.isPermanent);
        this.showLoader(true);
        try {
            const userRef = firebase.database().ref('users/' + userId);
            // Таймаут обязателен: если база не ответит, игрок раньше оставался
            // навсегда на экране «Загрузка...» с бесконечным спиннером.
            const snapshot = await this._withTimeout(userRef.once('value'), 15000);
            if (!snapshot || !snapshot.exists()) {
                this.showLoader(false);
                this.showToast('⚠️ Не удалось загрузить профиль. Обновите страницу', 'error');
                return;
            }
            if (snapshot.exists()) {
                this.userData = snapshot.val();
                if (this.userData.username !== currentUser) { localStorage.clear(); window.location.href = 'register.html'; return; }
                if (!this.userData.eventQuests) this.userData.eventQuests = { lastReset: 0, quests: [] };
                if (this.userData.eventContribution === undefined) this.userData.eventContribution = 0;
                if (this.userData.halloweenContribution === undefined) this.userData.halloweenContribution = 0;
                if (!Array.isArray(this.userData.halloweenClaimed)) this.userData.halloweenClaimed = [];
                if (this.userData.halloweenBonusAt === undefined) this.userData.halloweenBonusAt = 0;
                if (!this.userData.wishlist) this.userData.wishlist = null;
                if (!this.userData.rechargeBonus) this.userData.rechargeBonus = 0;
                if (!this.userData.clickerMastery) this.userData.clickerMastery = 0;
                if (!this.userData.eventBooster) this.userData.eventBooster = 0;
                if (!this.userData.seasonClaimed) this.userData.seasonClaimed = { free: [], premium: [] };
                if (!Array.isArray(this.userData.seasonClaimed.free)) this.userData.seasonClaimed.free = [];
                if (!Array.isArray(this.userData.seasonClaimed.premium)) this.userData.seasonClaimed.premium = [];
                if (this.userData.seasonLevel > this.MAX_SEASON_LEVEL) this.userData.seasonLevel = this.MAX_SEASON_LEVEL;
                if (!this.userData.seasonLevel) this.userData.seasonLevel = 1;
                if (!this.userData.seasonExp) this.userData.seasonExp = 0;
                if (this.userData.settings === undefined) {
                    this.userData.settings = { displayName: this.userData.username, theme: 'dark', notifications: true, sound: true, animations: true, language: 'ru', performanceMode: false };
                }
                // Разовая миграция: сезон перезапускается для всех (150 → 50 уровней).
                // Нужна потому, что у игрока может быть открыта вкладка со старой
                // версией игры, и её автосохранение перезаписывает откат в базе.
                if (this.userData.seasonVersion !== this.SEASON_VERSION) this.applySeasonReset();
            }
            this.applyDailyMigrations();
            this.applyOfflineEarnings();
            this.advanceStreakOnVisit();
        } catch (error) {
            console.error(error);
            // Сетевой сбой — НЕ повод стирать сессию. Если есть локальный кэш —
            // восстанавливаем аккаунт из него, иначе показываем ошибку.
            const userId = localStorage.getItem('userId');
            const cached = userId ? this._loadUserCache(userId) : null;
            if (cached) {
                this.userData = cached;
                this.applyDailyMigrations();
                this.applyOfflineEarnings();
                this.advanceStreakOnVisit();
                this.showLoader(false);
                console.log('📦 Профиль восстановлен из локального кэша');
                // Продолжаем инициализацию ниже — оффлайн-модалка и всё остальное
            } else {
                this.showLoader(false);
                this.showToast('⚠️ Не удалось загрузить профиль. Обновите страницу', 'error');
                return;
            }
        }
        this.loadElements();
        this.decorateTabs();
        this.migrateBoosts();
        this.setupEventListeners();
        this.updateUI();
        this.updateInventory();
        this.updateShopStatus();
        this.renderUpgrades();
        if (this.clickIcon && this.userData.currentSkin) this.clickIcon.src = this.skinsData[this.userData.currentSkin].image;
        this.applySkinTheme(this.userData.currentSkin);
        this.checkIfCreator();
        this.settings = new Settings(this);
        this.checkPerformanceMode();
        setTimeout(async () => {
            await this.checkCompensation();
            this.startAutoClicker();
            this.startPlaytimeTracker();
            this.startBubbles();
            this.updatePromocodesList();
            this.updatePromocodesHistory();
            this.updateLeaderboard('clicks');
            this.initEventsPage();
            this.initHalloweenEvent();
            this.initMemecoin();
            this.loadGlobalAnnouncements();
            this.initBanListener();
            this.initMaintenanceListener();
            this.updateSeasonUI();
            this.initSeasonScroll();
            this.initWeeklyStreakScroll();
            this.isLoaded = true;
            this.renderStreakCard();
            this.decorateRetentionTabs();
            this.showLoader(false);
            this.renderOfflineCard();   // модалка оффлайна показывается сразу после скрытия лоадера
            // Если был перезапуск сезона — записываем его в базу сразу, чтобы
            // старой вкладке было нечем перезаписать откат
            if (this._forceSaveOnce) { this._forceSaveOnce = false; this.flushSaveNow(); }
            this._invalidateRects();   // layout после старта мог сместиться
        }, 100);
    }

    // ===== РАЗОВЫЙ ПЕРЕЗАПУСК СЕЗОНА =====
    // Сезон ужат со 150 до MAX_SEASON_LEVEL уровней. Возвращаем всех в начало:
    // уровень, опыт и собранные награды обнуляются, а сезонные скины
    // (ДИЛИК МАСТЕР / ЛОРД / КОРОЛЬ) изымаются — их выдавали только за уровни
    // сезона, так что раньше 25/40/50 уровня их получить нельзя.
    // НЕ трогает: дилики, монеты, премиум-пропуск, клики, обычные скины,
    // достижения, 
    applySeasonReset() {
        if (!this.userData) return;
        const SEASON_SKINS = ['uragan_dragon_top3', 'uragan_holo_top10', 'uragan_banana_top50'];

        this.userData.seasonLevel = 1;
        this.userData.seasonExp = 0;
        this.userData.seasonClaimed = { free: [], premium: [] };

        // Забираем только сезонные скины, остальные не трогаем
        if (Array.isArray(this.userData.inventory)) {
            this.userData.inventory = this.userData.inventory.filter(s => !SEASON_SKINS.includes(s));
        } else {
            this.userData.inventory = ['classic'];
        }
        // Если был надет сезонный скин — возвращаем классический
        if (SEASON_SKINS.includes(this.userData.currentSkin)) {
            this.userData.currentSkin = 'classic';
            if (this.clickIcon) this.clickIcon.src = this.skinsData.classic.image;
        }

        this.userData.seasonVersion = this.SEASON_VERSION;
        this._savePending = true;        // изменения ждут записи в базу
        this._forceSaveOnce = true;      // пишем в базу сразу после загрузки
        this._tiersRaceKey = null;       // лента перерисуется под новый уровень
        this._uiCache = {};              // сбрасываем кэш цифр интерфейса
    }

    loadElements() {
        this.usernameDisplay = document.getElementById('usernameDisplay');
        this.moneySpan = document.getElementById('money');
        this.dilicksSpan = document.getElementById('dilicks');
        this.clicksSpan = document.getElementById('clicks');
        this.clickPowerSpan = document.getElementById('clickPower');
        this.playtimeSpan = document.getElementById('playtime');
        this.clickButton = document.getElementById('clickButton');
        this.clickIcon = document.getElementById('clickIcon');
        this.clickEffects = document.getElementById('clickEffects');
        this.navBtns = document.querySelectorAll('.nav-btn');
        this.tabs = document.querySelectorAll('.tab');
        this.buyBtns = document.querySelectorAll('.buy-btn');
        this.seasonProgress = document.getElementById('seasonProgress');
        this.seasonLevel = document.getElementById('seasonLevel');
        this.buyPremiumBtn = document.getElementById('buyPremiumBtn');
        this.leaderboardBtns = document.querySelectorAll('[data-leaderboard]');
        this.leaderboardBody = document.getElementById('leaderboardBody');
        // Иконки валют во вкладках таблицы — встроенные (assets в Telegram не грузится)
        document.querySelectorAll('.lb-tab-icon').forEach(img => {
            const kind = img.dataset.currency === 'money' ? 'money' : 'dilicks';
            img.src = GAME_LOCAL_ICONS[kind];
            img.onerror = () => { img.onerror = null; img.src = GAME_REMOTE_ICONS[kind]; };
        });
        this.inventoryGrid = document.getElementById('inventoryGrid');
        this.profileUsername = document.getElementById('profileUsername');
        this.profileLevel = document.getElementById('profileLevel');
        this.profileClicks = document.getElementById('profileClicks');
        this.profileMoney = document.getElementById('profileMoney');
        this.profileDilicks = document.getElementById('profileDilicks');
        this.profilePlaytime = document.getElementById('profilePlaytime');
        this.profileAvatar = document.getElementById('profileAvatar');
        this.achievementsGrid = document.getElementById('achievementsGrid');
        this.ownedSkinsList = document.getElementById('ownedSkinsList');
        this.skinProgressFill = document.getElementById('skinProgressFill');
        this.ownedSkins = document.getElementById('ownedSkins');
        this.totalSkins = document.getElementById('totalSkins');
        this.promocodeInput = document.getElementById('promocodeInput');
        this.activatePromocodeBtn = document.getElementById('activatePromocodeBtn');
        this.promocodeMessage = document.getElementById('promocodeMessage');
        this.promocodesList = document.getElementById('promocodesList');
        this.promocodesHistory = document.getElementById('promocodesHistory');
        this.navToggleBtn = document.getElementById('navToggleBtn');
        this.navLinks = document.querySelector('.nav-links');
        this.upgradesGrid = document.getElementById('upgradesGrid');
        this.moneyCurrencyBtn = document.getElementById('moneyCurrencyBtn');
        this.dilicksCurrencyBtn = document.getElementById('dilicksCurrencyBtn');
        this.exchangeModal = document.getElementById('exchangeModal');
        this.exchangeCloseBtn = document.getElementById('exchangeCloseBtn');
        this.exchangeTitle = document.getElementById('exchangeTitle');
        this.exchangeRate = document.getElementById('exchangeRate');
        this.exchangeDirection = document.getElementById('exchangeDirection');
        this.exchangeInput = document.getElementById('exchangeInput');
        this.exchangeResultValue = document.getElementById('exchangeResultValue');
        this.exchangeBalanceFrom = document.getElementById('exchangeBalanceFrom');
        this.exchangeConfirmBtn = document.getElementById('exchangeConfirmBtn');
        this.exchangeInputLabel = document.getElementById('exchangeInputLabel');
        const logoutBtn = document.getElementById('logoutBtn');
        if (logoutBtn) logoutBtn.addEventListener('click', () => this.logout());
    }

    // Хэллоуин-оформление (декор + баннер) на всех разделах, а не только на главной.
    // На главной блоки уже есть в HTML — их не дублируем, остальным добавляем.
    // Старые бусты могли попасть в inventory (покупались до введения стока).
    // Убираем их из inventory — больше они там не хранятся.
    migrateBoosts() {
        if (!this.userData || !Array.isArray(this.userData.inventory)) return;
        this.userData.inventory = this.userData.inventory.filter(id => !id.startsWith('boost_'));
    }

    decorateTabs() {
        const tabs = document.querySelectorAll('.content > .tab');
        const decorHtml = '<span>🎃</span><span>👻</span><span>🦇</span><span>🍬</span><span>🕸️</span><span>💀</span>';
        const bannerHtml = '<span class="hb-emoji">🎃</span>' +
            '<div class="hb-body">' +
            '<div class="hb-title">ХЭЛЛОУИН В DILIC CLICKER</div>' +
            '<div class="hb-text">Собирай конфеты в ивенте и попадай в топ!</div>' +
            '</div>' +
            '<span class="hb-emoji">👻</span>';
        const openEvent = () => { this.switchTab('events'); this.showHalloweenEvent(); };
        tabs.forEach((tab) => {
            if (!tab.querySelector('.hw-decor')) {
                const decor = document.createElement('div');
                decor.className = 'hw-decor';
                decor.setAttribute('aria-hidden', 'true');
                decor.innerHTML = decorHtml;
                tab.insertBefore(decor, tab.firstChild);
            }
            if (!tab.querySelector('.halloween-banner') && tab.id !== 'events') {
                const banner = document.createElement('div');
                banner.className = 'halloween-banner liquid-glass';
                banner.setAttribute('role', 'button');
                banner.tabIndex = 0;
                banner.innerHTML = bannerHtml;
                banner.addEventListener('click', openEvent);
                banner.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEvent(); }
                });
                tab.insertBefore(banner, tab.firstChild);
            }
        });
    }

    setupEventListeners() {
        // Сброс кэша позиций эффектов: положение кликера меняется при скролле/повороте
        window.addEventListener('resize', () => this._invalidateRects(), { passive: true });
        window.addEventListener('orientationchange', () => this._invalidateRects(), { passive: true });
        window.addEventListener('scroll', () => this._invalidateRects(), { passive: true });
        this.navBtns.forEach(btn => btn.addEventListener('click', (e) => { e.preventDefault(); this.switchTab(btn.dataset.tab); }));
        if (this.clickButton) this.clickButton.addEventListener('click', (e) => { e.preventDefault(); this.handleClick(e); });
        // Баннер на главной: клик открывает хэллоуин-ивент
        const halloweenBanner = document.getElementById('halloweenBanner');
        if (halloweenBanner) {
            const openHalloween = () => { this.switchTab('events'); this.showHalloweenEvent(); };
            halloweenBanner.addEventListener('click', openHalloween);
            halloweenBanner.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openHalloween(); }
            });
        }
        // Конфетный бонус на главной
        const candyBonusBtn = document.getElementById('candyBonusBtn');
        if (candyBonusBtn) candyBonusBtn.addEventListener('click', () => this.claimCandyBonus());
        // Фильтры инвентаря: «Все скины» / «ЛИМИТКИ»
        document.querySelectorAll('.inv-filter-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const filter = btn.dataset.filter;
                // Определяем родительский таб
                const parentTab = btn.closest('.tab');
                if (parentTab && parentTab.id === 'shop') {
                    // Фильтр магазина
                    this.shopFilter = filter;
                    document.querySelectorAll('#shop .inv-filter-btn').forEach((b) => b.classList.toggle('active', b === btn));
                    document.querySelectorAll('#shop .shop-item').forEach((item) => {
                        const cat = item.dataset.category;
                        if (filter === 'all') { item.style.display = ''; }
                        else if (filter === 'boosts') { item.style.display = cat === 'boosts' ? '' : 'none'; }
                        else { item.style.display = 'none'; }
                    });
                    // Секция промо в магазине
                    const promoSection = document.querySelector('#shop .promo-section');
                    if (promoSection) promoSection.style.display = filter === 'promo' ? '' : 'none';
                    // Секция сезона в магазине
                    const seasonSection = document.getElementById('season');
                    if (seasonSection) seasonSection.style.display = filter === 'season' ? '' : 'none';
                    if (filter === 'season') this._openSeasonInView();
                } else {
                    // Фильтр инвентаря
                    this.inventoryFilter = filter;
                    document.querySelectorAll('#inventory .inv-filter-btn').forEach((b) => b.classList.toggle('active', b === btn));
                    const skinGrid = document.getElementById('inventoryGrid');
                    const boostGrid = document.getElementById('boostInventoryGrid');
                    const upgradesGrid = document.getElementById('upgradesGrid');
                    if (skinGrid) skinGrid.style.display = (filter === 'boosts' || filter === 'upgrades') ? 'none' : '';
                    if (boostGrid) boostGrid.style.display = filter === 'boosts' ? '' : 'none';
                    if (upgradesGrid) upgradesGrid.style.display = filter === 'upgrades' ? '' : 'none';
                    if (filter === 'boosts') {
                        this.renderBoostInventory();
                    } else if (filter === 'upgrades') {
                        this.renderUpgrades();
                    } else {
                        this._inventoryKey = null;
                        this.updateInventory();
                    }
                }
            });
        });
        // Модалка престижа: открыть по клику на заголовок или ник
        document.querySelectorAll('.prestige-trigger').forEach(el => {
            el.addEventListener('click', (e) => { e.preventDefault(); this.openPrestigeModal(); });
        });
        const prestigeModal = document.getElementById('prestigeModal');
        if (prestigeModal) {
            const overlay = prestigeModal.querySelector('.prestige-modal-overlay');
            const closeBtn = document.getElementById('prestigeModalClose');
            if (overlay) overlay.addEventListener('click', () => this.closePrestigeModal());
            if (closeBtn) closeBtn.addEventListener('click', () => this.closePrestigeModal());
        }
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const m = document.getElementById('prestigeModal');
                if (m && m.classList.contains('active')) this.closePrestigeModal();
            }
        });
        // Оффлайн-модалка: закрытие по клику на подложку
        const offlineModal = document.getElementById('offlineModal');
        if (offlineModal) {
            const overlay = offlineModal.querySelector('.offline-modal-overlay');
            if (overlay) overlay.addEventListener('click', () => this.closeOfflineModal());
        }
        if (this.buyPremiumBtn) this.buyPremiumBtn.addEventListener('click', (e) => { e.preventDefault(); this.buyPremiumPass(); });
        if (this.activatePromocodeBtn) this.activatePromocodeBtn.addEventListener('click', (e) => { e.preventDefault(); this.activatePromocode(); });
        if (this.promocodeInput) this.promocodeInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') this.activatePromocode(); });
        if (this.navToggleBtn) {
            this.navToggleBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.navLinks.classList.toggle('hidden');
                const icon = this.navToggleBtn.querySelector('.toggle-icon');
                icon.textContent = this.navLinks.classList.contains('hidden') ? '▶' : '◀';
            });
        }
        this.leaderboardBtns.forEach(btn => btn.addEventListener('click', (e) => {
            e.preventDefault();
            this.leaderboardBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const input = document.getElementById('lbSearchInput');
            if (input) input.value = '';
            this.updateLeaderboard(btn.dataset.leaderboard);
        }));
        const lbRefreshBtn = document.getElementById('lbRefreshBtn');
        if (lbRefreshBtn) lbRefreshBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (this._leaderboardLoading) return;
            lbRefreshBtn.classList.add('spinning');
            this.updateLeaderboard(this._leaderboardType || 'clicks', true)
                .finally(() => setTimeout(() => lbRefreshBtn.classList.remove('spinning'), 400));
        });
        const lbSearch = document.getElementById('lbSearchInput');
        if (lbSearch) {
            let searchTimer = null;
            lbSearch.addEventListener('input', () => {
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => this._lbApplyFilter(), 120);
            });
        }
        this.buyBtns.forEach(btn => btn.addEventListener('click', (e) => {
            e.preventDefault(); e.stopPropagation();
            if (btn.disabled || btn.classList.contains('disabled')) return;
            this.buyItem(btn.dataset.item, parseInt(btn.dataset.price));
        }));
        if (this.moneyCurrencyBtn) this.moneyCurrencyBtn.addEventListener('click', () => this.openExchange('money'));
        if (this.dilicksCurrencyBtn) this.dilicksCurrencyBtn.addEventListener('click', () => this.openExchange('dilicks'));
        if (this.exchangeCloseBtn) this.exchangeCloseBtn.addEventListener('click', () => this.closeExchange());
        if (this.exchangeModal) this.exchangeModal.addEventListener('click', (e) => { if (e.target === this.exchangeModal) this.closeExchange(); });
        if (this.exchangeInput) this.exchangeInput.addEventListener('input', () => this.updateExchangePreview());
        document.querySelectorAll('.exchange-quick-btn').forEach(btn => btn.addEventListener('click', () => {
            const quick = btn.dataset.quick;
            if (quick === 'max') this.exchangeInput.value = this.exchangeFrom === 'money' ? this.userData.money : this.userData.dilicks;
            else this.exchangeInput.value = quick;
            this.updateExchangePreview();
        }));
        if (this.exchangeConfirmBtn) this.exchangeConfirmBtn.addEventListener('click', () => this.confirmExchange());

        const buyLevelBtn = document.getElementById('buyLevelBtn');
        if (buyLevelBtn) buyLevelBtn.addEventListener('click', (e) => { e.preventDefault(); this.openBuyLevelsModal(); });
        const buyLevelsCloseBtn = document.getElementById('buyLevelsCloseBtn');
        if (buyLevelsCloseBtn) buyLevelsCloseBtn.addEventListener('click', () => this.closeBuyLevelsModal());
        const buyLevelsModal = document.getElementById('buyLevelsModal');
        if (buyLevelsModal) buyLevelsModal.addEventListener('click', (e) => { if (e.target === buyLevelsModal) this.closeBuyLevelsModal(); });
        document.querySelectorAll('.buy-level-card').forEach(card => {
            card.addEventListener('click', () => this.buySeasonLevels(parseInt(card.dataset.levels)));
        });

        const claimAllBtn = document.getElementById('claimAllBtn');
        if (claimAllBtn) claimAllBtn.addEventListener('click', () => this.claimAllSeasonRewards());
    }

    switchTab(tabId) {
        // Таба «Улучшения» больше нет — он стал категорией инвентаря
        if (tabId === 'upgrades') { this.switchTab('inventory'); this._applyInventoryFilter('upgrades'); return; }
        this.navBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tabId));
        this.tabs.forEach(tab => tab.classList.toggle('active', tab.id === tabId));
        if (tabId === 'inventory') this._applyInventoryFilter(this.inventoryFilter || 'all');
        if (tabId === 'streak') {
            this.renderStreakCard();
            requestAnimationFrame(() => {
                const sc = document.getElementById('weeklyStreakTrackScroll');
                const cur = document.querySelector('.weekly-tier-column.current');
                if (sc && cur) sc.scrollLeft = Math.max(0, cur.offsetLeft - (sc.clientWidth / 2) + (cur.clientWidth / 2));
            });
        }
        if (tabId === 'profile') this.updateProfile();
        if (tabId === 'settings' && this.settings) this.settings.updateUI();
        if (tabId === 'shop') {
            this.updatePromocodesList();
            this.updatePromocodesHistory();
            // Скрыть промо-секцию если фильтр не promo
            const promoSec = document.querySelector('#shop .promo-section');
            if (promoSec && this.shopFilter !== 'promo') promoSec.style.display = 'none';
            // Показать/скрыть сезонную секцию по текущему фильтру
            const seasonSec = document.getElementById('season');
            if (seasonSec) seasonSec.style.display = this.shopFilter === 'season' ? '' : 'none';
            if (this.shopFilter === 'season') this._openSeasonInView();
        }
        if (tabId === 'promocodes') { this.switchTab('shop'); }
        if (tabId === 'leaderboard') {
            const activeTab = document.querySelector('.leaderboard-tabs .active');
            this.updateLeaderboard(activeTab ? activeTab.dataset.leaderboard : 'clicks');
        }
        if (tabId === 'events') this.showEventsList();
        if (tabId === 'memecoin') {
            this.renderMemecoin();
            // Вкладка только что стала видимой — даём браузеру посчитать размеры
            // контейнера и перерисовываем график под актуальную ширину.
            setTimeout(() => this.renderMemecoinChart(), 60);
        }
        this._invalidateRects();
    }

    // ===== СЕЗОННЫЙ ПРОПУСК (MAX_SEASON_LEVEL УРОВНЕЙ) =====
    _openSeasonInView() {
        this.updateSeasonUI();
        if (this._seasonAutoScrollFrame) cancelAnimationFrame(this._seasonAutoScrollFrame);
        this._seasonAutoScrollFrame = requestAnimationFrame(() => {
            const sc = document.getElementById('seasonTrackScroll');
            const cur = document.querySelector('.season-tier-column.current');
            if (!sc || !cur) return;
            sc.scrollLeft = Math.max(0, cur.offsetLeft - (sc.clientWidth / 2) + (cur.clientWidth / 2));
            this._seasonAutoScrollFrame = null;
        });
        setTimeout(() => this.updateScrollButtons(), 200);
    }

    getSeasonExpNeeded(level) {
        if (level <= 10) return 100 + (level - 1) * 50;
        if (level <= 50) return 600 + (level - 11) * 46;
        return 2550 + (level - 51) * 49;
    }

    // Начисление XP. Раньше здесь вызывался updateSeasonUI(), который перерисовывал
    // всю ленту из 150 уровней (600+ узлов и 450 картинок) НА КАЖДЫЙ КЛИК — это и был    // главный источник лагов. Теперь обновляется только прогресс-бар (троттлинг через rAF),
    // а лента трогается лишь тогда, когда реально меняется уровень.
    addSeasonExp(amount) {
        this._applySeasonExp(Math.max(1, Math.floor(amount / 100)));
    }

    // Пакетное начисление XP (автокликер): считаем один раз, в DOM пишем один раз
    addSeasonExpBatch(totalAmount) {
        if (!this.userData || totalAmount <= 0) return;
        this._applySeasonExp(Math.max(1, Math.floor(totalAmount / 100)));
    }

    _applySeasonExp(xpGain) {
        if (!this.userData) return;
        this.userData.seasonExp = (this.userData.seasonExp || 0) + xpGain;
        let leveledUp = false;
        while (this.userData.seasonLevel < this.MAX_SEASON_LEVEL) {
            const expNeeded = this.getSeasonExpNeeded(this.userData.seasonLevel);
            if (this.userData.seasonExp >= expNeeded) {
                this.userData.seasonExp -= expNeeded;
                this.userData.seasonLevel++;
                leveledUp = true;
            } else break;
        }
        if (this.userData.seasonLevel >= this.MAX_SEASON_LEVEL) this.userData.seasonExp = 0;
        this.scheduleSeasonBarSync();
        if (leveledUp) {
            this._tiersStateKey = null;      // уровень изменился — лента обновится один раз
            this._uiCache.seasonLevel = null;
            // Новый уровень = новые награды. Пересобираем ленту сразу,
            // иначе кнопки/галочки появятся лишь после перезагрузки.
            try { this.rebuildSeasonTiers(); } catch (e) { console.error('rebuildSeasonTiers:', e); }
            this.saveGame();
            this.showToast(`🎫 Новый уровень сезонного пропуска: ${this.userData.seasonLevel}!`, 'success');
        }
    }

    // Лёгкая синхронизация прогресс-бара: не чаще одного раза на кадр.
    // Предыдущий кадр отменяем: если rAF не отработал (фоновая вкладка),
    // старый id остался бы в _seasonBarFrame и бар не обновлялся бы никогда.
    scheduleSeasonBarSync() {
        if (typeof requestAnimationFrame === 'function') {
            if (this._seasonBarFrame) cancelAnimationFrame(this._seasonBarFrame);
            this._seasonBarFrame = requestAnimationFrame(() => {
                this._seasonBarFrame = null;
                this.syncSeasonBar();
            });
        } else {
            this.syncSeasonBar();
        }
    }

    syncSeasonBar() {
        if (!this.userData) return;
        // Ссылки на элементы могли разойтись с DOM — подхватываем заново
        if (!this.seasonProgress || !this.seasonProgress.isConnected) this.seasonProgress = document.getElementById('seasonProgress');
        if (!this.seasonLevel || !this.seasonLevel.isConnected) this.seasonLevel = document.getElementById('seasonLevel');
        const level = this.userData.seasonLevel || 1;
        const exp = this.userData.seasonExp || 0;
        const maxLevel = this.MAX_SEASON_LEVEL;
        const isMax = level >= maxLevel;
        const expNeeded = isMax ? 1 : this.getSeasonExpNeeded(level);
        const progress = isMax ? 100 : Math.min(100, (exp / expNeeded) * 100);

        if (this.seasonProgress) this.seasonProgress.style.width = progress + '%';
        if (this.seasonLevel && this._uiCache.seasonLevel !== level) {
            this.seasonLevel.textContent = level;
            this._uiCache.seasonLevel = level;
        }
        const seasonExpTextEl = document.getElementById('seasonExpText');
        if (seasonExpTextEl) {
            const text = isMax ? 'МАКСИМУМ' : `${this.formatNumber(exp)} / ${this.formatNumber(expNeeded)} XP`;
            if (this._uiCache.seasonExpText !== text) {
                seasonExpTextEl.textContent = text;
                this._uiCache.seasonExpText = text;
            }
        }
    }

    // Полное обновление сезонной вкладки (шапка + лента). Вызывается только при
    // открытии вкладки «Сезон» и после покупок/получения наград — НЕ в цикле клика.
    updateSeasonUI() {
        this.syncSeasonBar();

        const level = this.userData.seasonLevel || 1;
        const premiumBtnTextEl = document.getElementById('premiumBtnText');
        const buyPremiumBtn = document.getElementById('buyPremiumBtn');
        const buyLevelBtn = document.getElementById('buyLevelBtn');
        const buyLevelTextEl = document.getElementById('buyLevelText');
        const buyLevelsBalanceEl = document.getElementById('buyLevelsBalance');
        const cache = this._uiCache;

        // Покупка премиума / уровней: пишем в DOM только при реальном изменении
        const premiumKey = 'premium:' + (this.userData.premiumPass ? '1' : '0');
        if (buyPremiumBtn && premiumBtnTextEl && cache.premiumBtn !== premiumKey) {
            if (this.userData.premiumPass) {
                buyPremiumBtn.classList.add('active');
                buyPremiumBtn.disabled = true;
                premiumBtnTextEl.textContent = '✔ ПРЕМИУМ АКТИВЕН';
            } else {
                buyPremiumBtn.classList.remove('active');
                buyPremiumBtn.disabled = false;
                premiumBtnTextEl.innerHTML = `${this.getDilicksIcon()} КУПИТЬ ПРЕМИУМ — 15000`;
            }
            cache.premiumBtn = premiumKey;
        }

        const levelKey = level >= this.MAX_SEASON_LEVEL ? 'max' : 'buy';
        if (buyLevelBtn && buyLevelTextEl && cache.buyLevelBtn !== levelKey) {
            if (level >= this.MAX_SEASON_LEVEL) {
                buyLevelBtn.disabled = true;
                buyLevelTextEl.textContent = '🏆 МАКС. УРОВЕНЬ';
            } else {
                buyLevelBtn.disabled = false;
                buyLevelTextEl.textContent = '⬆️ КУПИТЬ УРОВНИ';
            }
            cache.buyLevelBtn = levelKey;
        }

        if (buyLevelsBalanceEl) {
            const balKey = this.userData.dilicks || 0;
            if (cache.buyLevelsBalance !== balKey) {
                buyLevelsBalanceEl.textContent = this.formatNumber(balKey);
                cache.buyLevelsBalance = balKey;
            }
        }

        const claimAllBtn = document.getElementById('claimAllBtn');
        if (claimAllBtn) {
            const hasClaimable = this.hasClaimableSeasonRewards();
            if (cache.claimAll !== hasClaimable) {
                claimAllBtn.disabled = !hasClaimable;
                claimAllBtn.textContent = hasClaimable ? '🎁 СОБРАТЬ ВСЁ' : '✔ ВСЁ СОБРАНО';
                cache.claimAll = hasClaimable;
            }
        }

        this.renderSeasonTiers();
    }

    hasClaimableSeasonRewards() {
        const level = this.userData.seasonLevel || 1;
        const premium = this.userData.premiumPass || false;
        const claimed = this.userData.seasonClaimed || { free: [], premium: [] };
        // Set вместо includes() внутри цикла: было O(n²) на каждый вызов
        const claimedFree = new Set(claimed.free || []);
        const claimedPremium = new Set(claimed.premium || []);
        for (let lvl = 1; lvl <= level; lvl++) {
            if (!claimedFree.has(lvl)) return true;
            if (premium && !claimedPremium.has(lvl)) return true;
        }
        return false;
    }

    // Быстрый кэшированный формат чисел (toLocaleString в цикле клика — дорого).
    // Локаль не задаём жёстко — формат остаётся ровно таким, как был.
    formatNumber(value) {
        const num = Number(value) || 0;
        if (num < 100000) return num.toLocaleString();
        const suffixes = ['', 'K', 'M', 'B', 'QA', 'QI', 'S', 'O', 'N', 'D', 'U', 'Du'];
        let tier = Math.floor(Math.log10(num) / 3);
        if (tier >= suffixes.length) return num.toExponential(2);
        let scaled = num / Math.pow(10, tier * 3);
        // 999 999 не должно превращаться в «1000K» — поднимаемся на разряд выше
        if (scaled >= 999.95 && tier + 1 < suffixes.length) {
            tier += 1;
            scaled = num / Math.pow(10, tier * 3);
        }
        return scaled.toFixed(1).replace(/\.0$/, '') + suffixes[tier];
    }

    async claimAllSeasonRewards() {
        if (this._claimingAll) return;
        this._claimingAll = true;
        try {
            const level = this.userData.seasonLevel || 1;
            const premium = this.userData.premiumPass || false;
            if (!this.userData.seasonClaimed) this.userData.seasonClaimed = { free: [], premium: [] };
            if (!Array.isArray(this.userData.seasonClaimed.free)) this.userData.seasonClaimed.free = [];
            if (!Array.isArray(this.userData.seasonClaimed.premium)) this.userData.seasonClaimed.premium = [];
            if (!this.userData.inventory) this.userData.inventory = [];

            let claimedCount = 0;
            let totalMoney = 0;
            let totalDilicks = 0;
            let newSkins = [];

            for (let lvl = 1; lvl <= level; lvl++) {
                if (!this.userData.seasonClaimed.free.includes(lvl)) {
                    const r = this.getSeasonReward(lvl, false);
                    if (r.type === 'money') { this.userData.money += r.value; totalMoney += r.value; }
                    else if (r.type === 'dilicks') { this.userData.dilicks += r.value; totalDilicks += r.value; }
                    else if (r.type === 'skin') {
                        if (!this.userData.inventory.includes(r.skinId)) { this.userData.inventory.push(r.skinId); newSkins.push(r.name); }
                        else { this.userData.dilicks += 1000; totalDilicks += 1000; }
                    }
                    this.userData.seasonClaimed.free.push(lvl);
                    claimedCount++;
                }

                if (premium && !this.userData.seasonClaimed.premium.includes(lvl)) {
                    const r = this.getSeasonReward(lvl, true);
                    if (r.type === 'money') { this.userData.money += r.value; totalMoney += r.value; }
                    else if (r.type === 'dilicks') { this.userData.dilicks += r.value; totalDilicks += r.value; }
                    else if (r.type === 'skin') {
                        if (!this.userData.inventory.includes(r.skinId)) { this.userData.inventory.push(r.skinId); newSkins.push(r.name); }
                        else { this.userData.dilicks += 1000; totalDilicks += 1000; }
                    }
                    this.userData.seasonClaimed.premium.push(lvl);
                    claimedCount++;
                }
            }

            if (claimedCount === 0) {
                this.showToast('⚠️ Нечего собирать', 'warning');
                return;
            }

            this.showClaimAllAnimation(claimedCount, totalMoney, totalDilicks, newSkins);
            // Полная пересборка ленты — все галочки появляются сразу (как в стрике).
            try { this.rebuildSeasonTiers(); } catch (e) { console.error('rebuildSeasonTiers:', e); }
            try { this.updateUI(); } catch (e) { console.error('updateUI:', e); }
            try { this.updateInventory(); } catch (e) { console.error('updateInventory:', e); }
            try { this.updateShopStatus(); } catch (e) { console.error('updateShopStatus:', e); }
            try { await this.saveGame(true); } catch (e) { console.error('saveGame:', e); }
            try { this.checkAchievements(); } catch (e) { console.error('checkAchievements:', e); }
        } catch (err) {
            console.error('❌ Ошибка claimAllSeasonRewards:', err);
            this.showToast('⚠️ Ошибка сбора: ' + err.message, 'warning');
        } finally {
            this._claimingAll = false;
        }
    }

    showClaimAllAnimation(count, money, dilicks, skins) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:radial-gradient(circle at center,rgba(255,215,0,0.2),rgba(0,0,0,0.9));backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);z-index:99999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:20px;opacity:0;transition:opacity 0.4s ease;pointer-events:none;padding:20px;';
        const title = document.createElement('div');
        title.textContent = '🎁 ПОЛУЧЕНО!';
        title.style.cssText = 'font-size:2.5rem;font-weight:900;background:linear-gradient(135deg,#ffd700,#ff8800,#ffd700);background-size:200% 200%;-webkit-background-clip:text;-webkit-text-fill-color:transparent;text-shadow:0 0 40px rgba(255,215,0,0.6);opacity:0;transform:translateY(30px) scale(0.8);transition:all 0.6s cubic-bezier(0.68,-0.55,0.265,1.55);text-align:center;';
        const countText = document.createElement('div');
        countText.textContent = `${count} НАГРАД`;
        countText.style.cssText = 'font-size:2rem;font-weight:800;color:gold;text-shadow:0 0 20px gold;opacity:0;transition:opacity 0.5s ease 0.3s;';
        const rewardsBox = document.createElement('div');
        rewardsBox.style.cssText = 'display:flex;flex-direction:column;gap:12px;background:rgba(20,25,35,0.95);border:2px solid gold;border-radius:30px;padding:25px 35px;opacity:0;transform:scale(0.8);transition:all 0.6s cubic-bezier(0.68,-0.55,0.265,1.55) 0.5s;box-shadow:0 0 40px rgba(255,215,0,0.4);max-height:60vh;overflow-y:auto;';
        let rewardsHtml = '';
        // Эмодзи-мешочек и алмазик убраны: остаётся своя иконка валюты игры
        if (money > 0) rewardsHtml += `<div style="display:flex;align-items:center;gap:10px;color:white;font-size:1.3rem;font-weight:700;">+${this.formatNumber(money)} <img src="${this.MONEY_ICON}" style="width:24px;height:24px;border-radius:50%;"></div>`;
        if (dilicks > 0) rewardsHtml += `<div style="display:flex;align-items:center;gap:10px;color:white;font-size:1.3rem;font-weight:700;">+${this.formatNumber(dilicks)} <img src="${this.DILICKS_ICON}" onerror="this.onerror=null;this.src='${this.DILICKS_ICON_REMOTE}';" style="width:24px;height:24px;border-radius:50%;"></div>`;
        if (skins.length > 0) {
            rewardsHtml += `<div style="color:gold;font-size:1rem;font-weight:700;margin-top:5px;">★ Новые скины:</div>`;
            skins.forEach(s => { rewardsHtml += `<div style="color:white;font-size:0.95rem;font-weight:600;">• ${s}</div>`; });
        }
        rewardsBox.innerHTML = rewardsHtml;
        overlay.appendChild(title);
        overlay.appendChild(countText);
        overlay.appendChild(rewardsBox);
        document.body.appendChild(overlay);
        for (let i = 0; i < 50; i++) {
            const p = document.createElement('div');
            const s = Math.random() * 8 + 3;
            p.style.cssText = `position:absolute;width:${s}px;height:${s}px;background:radial-gradient(circle,gold,transparent);border-radius:50%;top:50%;left:50%;box-shadow:0 0 12px gold;pointer-events:none;transition:all ${1.5 + Math.random() * 1.5}s cubic-bezier(0.68,-0.55,0.265,1.55);opacity:1;`;
            overlay.appendChild(p);
            const a = (Math.PI * 2 * i) / 50 + Math.random() * 0.5;
            const d = 150 + Math.random() * 400;
            setTimeout(() => { p.style.transform = `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px) scale(0)`; p.style.opacity = '0'; }, 100);
        }
        requestAnimationFrame(() => {
            overlay.style.opacity = '1';
            setTimeout(() => { title.style.opacity = '1'; title.style.transform = 'translateY(0) scale(1)'; }, 200);
            setTimeout(() => { countText.style.opacity = '1'; }, 500);
            setTimeout(() => { rewardsBox.style.opacity = '1'; rewardsBox.style.transform = 'scale(1)'; if (navigator.vibrate) navigator.vibrate([50, 50, 100]); }, 800);
        });
        setTimeout(() => { overlay.style.opacity = '0'; setTimeout(() => overlay.remove(), 500); }, 4500);
    }

    // ===== НАГРАДЫ СЕЗОНА =====
    // Сезон сокращён со 150 до MAX_SEASON_LEVEL (50) уровней, поэтому редкие
    // премиум-скины перенесены на достижимые уровни:
    //   ДИЛИК МАСТЕР (×55)  — 25 уровень
    //   ДИЛИК ЛОРД   (×100) — 40 уровень
    //   ДИЛИК КОРОЛЬ (×145) — 50 уровень, главная награда сезона
    getSeasonReward(level, isPremium) {
        const maxLevel = this.MAX_SEASON_LEVEL;
        if (isPremium) {
            if (level >= maxLevel) return { type: 'skin', skinId: 'uragan_dragon_top3', name: 'ДИЛИК КОРОЛЬ' };
            if (level === 40) return { type: 'skin', skinId: 'uragan_holo_top10', name: 'ДИЛИК ЛОРД' };
            if (level === 25) return { type: 'skin', skinId: 'uragan_banana_top50', name: 'ДИЛИК МАСТЕР' };
            if (level % 15 === 0) return { type: 'dilicks', value: 10000 };
            if (level % 5 === 0) return { type: 'dilicks', value: 2500 };
            if (level % 3 === 0) return { type: 'dilicks', value: 500 };
            if (level === 5) return { type: 'dilicks', value: 1500 };
            if (level === 20) return { type: 'dilicks', value: 2000 };
            if (level % 2 === 0) return { type: 'money', value: 15000 };
            return { type: 'money', value: 7500 };
        } else {
            if (level >= maxLevel) return { type: 'dilicks', value: 25000 };
            if (level === 40) return { type: 'dilicks', value: 10000 };
            if (level === 25) return { type: 'dilicks', value: 2500 };
            if (level % 15 === 0) return { type: 'dilicks', value: 1500 };
            if (level % 5 === 0) return { type: 'dilicks', value: 200 };
            if (level % 3 === 0) return { type: 'money', value: 3000 };
            return { type: 'money', value: 800 };
        }
    }

    // ===== ЛЕНТА СЕЗОНА: инкрементальный рендер =====
    // Было: на каждый вызов innerHTML = '' и создание 150 колонок = 600+ узлов,
    // 300 кнопок со своими слушателями и 450 <img> с внешних CDN. Обновление
    // состояния теперь меняет только атрибуты у уже созданных узлов, картинки
    // больше не перезагружаются, а кнопки «ЗАБРАТЬ» обрабатываются делегированием.
    // Ключ состояния ленты: уровень + премиум + фактические наборы полученных
    // наград. По одному лишь количеству нельзя отличить «забрали 5-й» от
    // «забрали 6-й», поэтому DOM иногда не перерисовывался без перезагрузки.
    _tiersKey(level, premium, claimedFree, claimedPremium) {
        const sortNum = (a, b) => a - b;
        const free = Array.from(claimedFree).sort(sortNum).join(',');
        const prem = Array.from(claimedPremium).sort(sortNum).join(',');
        return level + ':' + (premium ? 1 : 0) + ':' + free + ':' + prem;
    }

    // Полная пересборка ленты сезона (как в стрике). Кэш узлов сбрасывается,
    // поэтому галочка/кнопка отрисовываются сразу после получения награды,
    // а не после перезагрузки страницы.
    rebuildSeasonTiers() {
        this._tiersCache = null;
        this._tiersRendered = false;
        this._tiersRaceKey = null;
        this._tiersDeferScheduled = false;
        this._uiCache.claimAll = null;
        this._uiCache.seasonExpText = null;
        this.updateSeasonUI();
    }

    renderSeasonTiers() {
        const container = document.getElementById('seasonTrack');
        if (!container) return;

        // Сезон внутри вкладки «Магазин» — ждём, пока фильтр «СЕЗОН» реально показан.
        const seasonBlock = document.getElementById('season');
        const shopTab = document.getElementById('shop');
        const tabVisible = !!seasonBlock && seasonBlock.style.display !== 'none'
            && !!shopTab && shopTab.classList.contains('active');
        if (!this._tiersRendered && !tabVisible) {
            if (!this._tiersDeferScheduled) {
                this._tiersDeferScheduled = true;
                // Собираем напрямую, без повторного входа в renderSeasonTiers
                const build = () => {
                    this._tiersDeferScheduled = false;
                    if (this._tiersRendered) return;
                    const c = document.getElementById('seasonTrack');
                    if (!c || !this.userData) return;
                    const level = this.userData.seasonLevel || 1;
                    const prem = this.userData.premiumPass || false;
                    const free = new Set((this.userData.seasonClaimed && this.userData.seasonClaimed.free) || []);
                    const premClaimed = new Set((this.userData.seasonClaimed && this.userData.seasonClaimed.premium) || []);
                    this._buildSeasonTiers(c, level, prem, free, premClaimed);
                    const raceKey = this._tiersKey(level, prem, free, premClaimed);
                    this._tiersRaceKey = raceKey;
                    this.updateScrollButtons();
                };
                if (typeof requestIdleCallback === 'function') requestIdleCallback(build, { timeout: 1500 });
                else setTimeout(build, 300);
            }
            return;
        }

        const currentLevel = this.userData.seasonLevel || 1;
        const premium = this.userData.premiumPass || false;
        const claimedFree = new Set((this.userData.seasonClaimed && this.userData.seasonClaimed.free) || []);
        const claimedPremium = new Set((this.userData.seasonClaimed && this.userData.seasonClaimed.premium) || []);

        // Если с прошлого рендера ничего не изменилось — вообще не трогаем DOM
        const raceKey = this._tiersKey(currentLevel, premium, claimedFree, claimedPremium);
        if (this._tiersRendered && this._tiersRaceKey === raceKey) return;
        this._tiersRaceKey = raceKey;

        // Если сменилось только состояние (уровень/награды) — обновляем атрибуты,
        // не трогая структуру. Полная сборка нужна один раз.
        const maxLevel = this.MAX_SEASON_LEVEL;
        if (this._tiersCache && this._tiersCache.count === maxLevel) {
            for (let level = 1; level <= maxLevel; level++) {
                const entry = this._tiersCache.columns[level - 1];
                if (!entry) continue;
                this.updateTierColumn(entry, level, currentLevel, premium, claimedFree, claimedPremium);
            }
            setTimeout(() => this.updateScrollButtons(), 100);
            return;
        }

        this._buildSeasonTiers(container, currentLevel, premium, claimedFree, claimedPremium);
        setTimeout(() => this.updateScrollButtons(), 100);
    }

    _buildSeasonTiers(container, currentLevel, premium, claimedFree, claimedPremium) {
        // 1) вся разметка собирается в фрагменте (одна вставка в DOM)
        const frag = document.createDocumentFragment();
        const columns = [];
        const maxLevel = this.MAX_SEASON_LEVEL;

        for (let level = 1; level <= maxLevel; level++) {
            const column = document.createElement('div');
            column.dataset.level = level;

            const badge = document.createElement('div');
            badge.className = 'season-tier-badge';
            badge.textContent = level;
            column.appendChild(badge);

            const premCell = document.createElement('div');
            premCell.className = 'season-tier-cell liquid-glass';
            const premContent = this.createRewardContent(this.getSeasonReward(level, true));
            premCell.appendChild(premContent.el);
            const premStatus = document.createElement('span');
            premStatus.className = 'season-tier-status';
            const premBtn = document.createElement('button');
            premBtn.type = 'button';
            premBtn.className = 'season-tier-claim-btn liquid-glass';
            premBtn.textContent = 'ЗАБРАТЬ';
            premBtn.dataset.level = level;
            premBtn.dataset.tier = 'premium';
            premBtn.hidden = true;
            // Кликаем НАПРЯМУЮ по кнопке: делегирование от контейнера теряется,
            // когда клик перехватывает другой слой поверх ленты.
            premBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.claimSeasonReward(level, true);
            });
            premCell.appendChild(premStatus);
            premCell.appendChild(premBtn);
            column.appendChild(premCell);

            const freeCell = document.createElement('div');
            freeCell.className = 'season-tier-cell liquid-glass';
            freeCell.dataset.premium = '0';
            const freeContent = this.createRewardContent(this.getSeasonReward(level, false));
            freeCell.appendChild(freeContent.el);
            const freeStatus = document.createElement('span');
            freeStatus.className = 'season-tier-status';
            const freeBtn = document.createElement('button');
            freeBtn.type = 'button';
            freeBtn.className = 'season-tier-claim-btn liquid-glass';
            freeBtn.textContent = 'ЗАБРАТЬ';
            freeBtn.dataset.level = level;
            freeBtn.dataset.tier = 'free';
            freeBtn.hidden = true;
            freeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.claimSeasonReward(level, false);
            });
            freeCell.appendChild(freeStatus);
            freeCell.appendChild(freeBtn);
            column.appendChild(freeCell);

            const entry = {
                column: column,
                badge: badge,
                premium: { cell: premCell, status: premStatus, btn: premBtn, content: premContent },
                free: { cell: freeCell, status: freeStatus, btn: freeBtn, content: freeContent }
            };
            columns.push(entry);
            frag.appendChild(column);
        }

        // 2) наполняем состояниями до вставки в DOM
        for (let level = 1; level <= maxLevel; level++) {
            this.updateTierColumn(columns[level - 1], level, currentLevel, premium, claimedFree, claimedPremium);
        }

        // 3) одна вставка вместо сотен appendChild
        container.innerHTML = '';
        container.appendChild(frag);

        // 4) делегирование клика: один слушатель вместо 300
        if (this._tiersClickHandler) container.removeEventListener('click', this._tiersClickHandler);
        this._tiersClickHandler = (e) => {
            // e.target может быть text node (текст кнопки) — у text node нет .closest()
            let el = e.target;
            if (el && !(el instanceof Element)) el = el.parentElement;
            if (!el) return;
            const btn = el.closest('.season-tier-claim-btn');
            if (!btn || btn.hidden) return;
            e.preventDefault();
            e.stopPropagation();
            this.claimSeasonReward(parseInt(btn.dataset.level, 10), btn.dataset.tier === 'premium');
        };
        container.addEventListener('click', this._tiersClickHandler);

        this._tiersCache = { count: maxLevel, columns: columns };
        this._tiersRendered = true;
    }

    updateTierColumn(entry, level, currentLevel, premium, claimedFree, claimedPremium) {
        if (!entry) return;
        const isCurrent = level === currentLevel;
        const isUnlocked = level <= currentLevel;

        const columnClass = 'season-tier-column' + (isCurrent ? ' current' : '') + (isUnlocked ? ' unlocked' : '');
        if (entry.column.className !== columnClass) entry.column.className = columnClass;

        this._updateTierCell(entry.premium, level, true, premium && isUnlocked, claimedPremium.has(level), premium);
        this._updateTierCell(entry.free, level, false, isUnlocked, claimedFree.has(level), premium);
    }

    _updateTierCell(cell, level, isPremium, unlocked, claimed, hasPremiumPass) {
        const cls = 'season-tier-cell liquid-glass'
            + (isPremium ? ' premium' : '')
            + (unlocked ? ' unlocked' : '')
            + (claimed ? ' claimed' : '')
            + (!unlocked && !claimed ? ' locked' : '');
        if (cell.cell.className !== cls) cell.cell.className = cls;

        // Значок статуса / кнопка получения (внешний вид как был: ✔ / ЗАБРАТЬ / 👑 или 🔒)
        if (claimed) {
            if (cell.status.textContent !== '✔') cell.status.textContent = '✔';
            if (cell.status.className !== 'season-tier-status claimed-mark') cell.status.className = 'season-tier-status claimed-mark';
            if (!cell.status.hidden) cell.status.hidden = false;
            if (cell.btn.hidden !== true) cell.btn.hidden = true;
        } else if (unlocked) {
            if (!cell.status.hidden) cell.status.hidden = true;
            if (cell.btn.hidden !== false) cell.btn.hidden = false;
        } else {
            const glyph = (isPremium && !hasPremiumPass) ? '👑' : '🔒';
            if (cell.status.textContent !== glyph) cell.status.textContent = glyph;
            if (cell.status.className !== 'season-tier-status locked-mark') cell.status.className = 'season-tier-status locked-mark';
            if (!cell.status.hidden) cell.status.hidden = false;
            if (cell.btn.hidden !== true) cell.btn.hidden = true;
        }

        const reward = this.getSeasonReward(level, isPremium);
        this.applyRewardContent(cell.content, reward);
    }

    // Разметка награды создаётся ОДИН раз. Раньше innerHTML со <img> заставлял
    // браузер заново скачивать/декодировать 450 картинок на каждую перерисовку.
    createRewardContent(reward) {
        const el = document.createElement('div');
        el.style.display = 'flex';
        el.style.flexDirection = 'column';
        el.style.alignItems = 'center';
        el.style.gap = '4px';

        let img = null;
        let text = null;
        if (reward.type === 'money' || reward.type === 'dilicks') {
            img = document.createElement('img');
            img.className = 'season-tier-icon';
            img.src = reward.type === 'money' ? this.MONEY_ICON : this.DILICKS_ICON;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.draggable = false;
            text = document.createElement('div');
            text.className = 'season-tier-value';
            el.appendChild(img);
            el.appendChild(text);
        } else if (reward.type === 'skin') {
            const skin = this.skinsData[reward.skinId];
            img = document.createElement('img');
            img.className = 'season-tier-icon';
            img.src = skin ? skin.image : this.DILICKS_ICON;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.draggable = false;
            text = document.createElement('div');
            text.className = 'season-tier-name';
            text.textContent = reward.name;
            el.appendChild(img);
            el.appendChild(text);
        }
        const content = { el: el, img: img, text: text, sig: null };
        return content;
    }

    applyRewardContent(content, reward) {
        if (!content || !content.text) return;
        let valueText = '';
        if (reward.type === 'money' || reward.type === 'dilicks') valueText = this.formatNumber(reward.value);
        else if (reward.type === 'skin') valueText = reward.name || '';

        // signature: если содержимое не изменилось — не трогаем DOM вообще
        const sig = reward.type + ':' + valueText;
        if (content.sig === sig) return;
        content.sig = sig;
        if (content.text.textContent !== valueText) content.text.textContent = valueText;
    }

    async claimSeasonReward(level, isPremium) {
        if (this._claimingTier) { this.showToast('⏳ Подожди, прошлая награда ещё выдаётся', 'warning'); return; }
        if (level > (this.userData.seasonLevel || 1)) { this.showToast('🔒 Уровень ещё не открыт', 'warning'); return; }
        if (isPremium && !this.userData.premiumPass) { this.showToast('👑 Нужен премиум-пропуск', 'warning'); return; }
        if (!this.userData.seasonClaimed) this.userData.seasonClaimed = { free: [], premium: [] };
        const key = isPremium ? 'premium' : 'free';
        if (!Array.isArray(this.userData.seasonClaimed[key])) this.userData.seasonClaimed[key] = [];
        if (this.userData.seasonClaimed[key].includes(level)) { this.showToast('✔ Уже забрано', 'warning'); return; }
        this._claimingTier = true;
        try {
            const reward = this.getSeasonReward(level, isPremium);
            let toastMsg = '';
            if (reward.type === 'money') { this.userData.money += reward.value; toastMsg = `+${this.formatNumber(reward.value)} ${this.getMoneyIcon()}`; }
            else if (reward.type === 'dilicks') { this.userData.dilicks += reward.value; toastMsg = `+${this.formatNumber(reward.value)} ${this.getDilicksIcon()}`; }
            else if (reward.type === 'skin') {
                if (!this.userData.inventory) this.userData.inventory = [];
                if (!this.userData.inventory.includes(reward.skinId)) { this.userData.inventory.push(reward.skinId); toastMsg = `Скин "${reward.name}" ★`; }
                else { this.userData.dilicks += 1000; toastMsg = `+1000 ${this.getDilicksIcon()} (скин был)`; }
            }
            this.userData.seasonClaimed[key].push(level);
            this.showToast(`✔ Получено: ${toastMsg}`, 'success');
            try { await this.saveGame(true); } catch (e) { console.error('saveGame:', e); }   // награду нельзя терять при закрытии
            // Полная пересборка ленты — галочка/кнопка видны сразу (как в стрике).
            try { this.rebuildSeasonTiers(); } catch (e) { console.error('rebuildSeasonTiers:', e); }
            try { this.updateUI(); } catch (e) { console.error('updateUI:', e); }
            try { this.updateInventory(); } catch (e) { console.error('updateInventory:', e); }
            try { this.updateShopStatus(); } catch (e) { console.error('updateShopStatus:', e); }
            try { this.checkAchievements(); } catch (e) { console.error('checkAchievements:', e); }
        } finally {
            this._claimingTier = false;
        }
    }

    async buyPremiumPass() {
        if (this.userData.premiumPass) return;
        const PREMIUM_COST = 15000;
        if (this.userData.dilicks < PREMIUM_COST) {
            this.showToast(`❌ Недостаточно диликов! Нужно: ${this.formatNumber(PREMIUM_COST)} ${this.getDilicksIcon()}`, 'error');
            return;
        }
        this.userData.dilicks -= PREMIUM_COST;
        this.userData.premiumPass = true;
        const oldLevel = this.userData.seasonLevel || 1;
        const bonusLevels = 10;
        const newLevel = Math.min(this.MAX_SEASON_LEVEL, oldLevel + bonusLevels);
        this.userData.seasonLevel = newLevel;
        this.updateUI();
        this.updateSeasonUI();
        await this.saveGame(true);   // покупка за дилики фиксируется сразу
        this.showPremiumActivationAnimation(oldLevel, newLevel);
        this.showToast(`👑 ПРЕМИУМ АКТИВЕН! +${bonusLevels} уровней сразу!`, 'success');
    }

    showPremiumActivationAnimation(oldLevel, newLevel) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:radial-gradient(circle at center,rgba(255,215,0,0.15),rgba(0,0,0,0.9));backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);z-index:99999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:25px;opacity:0;transition:opacity 0.5s ease;pointer-events:none;';
        const title = document.createElement('div');
        title.textContent = '👑 ПРЕМИУМ АКТИВИРОВАН 👑';
        title.style.cssText = 'font-size:2.5rem;font-weight:900;background:linear-gradient(135deg,#ffd700,#ff8800,#ffd700);-webkit-background-clip:text;-webkit-text-fill-color:transparent;text-shadow:0 0 40px rgba(255,215,0,0.6);opacity:0;transform:translateY(30px) scale(0.8);transition:all 0.6s cubic-bezier(0.68,-0.55,0.265,1.55);text-align:center;';
        const bonusText = document.createElement('div');
        bonusText.textContent = `+${newLevel - oldLevel} УРОВНЕЙ`;
        bonusText.style.cssText = 'font-size:4rem;font-weight:900;color:gold;text-shadow:0 0 30px gold,0 0 60px rgba(255,215,0,0.6);opacity:0;transform:scale(0.3);transition:all 0.5s cubic-bezier(0.68,-0.55,0.265,1.55);';
        const levelTrack = document.createElement('div');
        levelTrack.style.cssText = 'display:flex;align-items:center;gap:15px;color:white;font-size:1.5rem;font-weight:700;opacity:0;transition:opacity 0.5s ease 0.8s;';
        levelTrack.innerHTML = `<span style="color:rgba(255,255,255,0.5);">LVL ${oldLevel}</span><div style="width:300px;height:12px;background:rgba(255,255,255,0.1);border-radius:10px;overflow:hidden;position:relative;"><div id="premiumProgressBar" style="position:absolute;top:0;left:0;height:100%;width:0%;background:linear-gradient(90deg,gold,#ffaa00,gold);border-radius:10px;box-shadow:0 0 20px gold;transition:width 1.5s cubic-bezier(0.68,-0.55,0.265,1.55);"></div></div><span style="color:gold;text-shadow:0 0 15px gold;">LVL ${newLevel}</span>`;
        overlay.appendChild(title);
        overlay.appendChild(bonusText);
        overlay.appendChild(levelTrack);
        document.body.appendChild(overlay);
        for (let i = 0; i < 40; i++) {
            const particle = document.createElement('div');
            const size = Math.random() * 10 + 4;
            particle.style.cssText = `position:absolute;width:${size}px;height:${size}px;background:radial-gradient(circle,gold,transparent);border-radius:50%;top:50%;left:50%;box-shadow:0 0 15px gold;pointer-events:none;transition:all ${1.5 + Math.random() * 1.5}s cubic-bezier(0.68,-0.55,0.265,1.55);opacity:1;z-index:100000;`;
            overlay.appendChild(particle);
            const angle = (Math.PI * 2 * i) / 40 + Math.random() * 0.5;
            const distance = 150 + Math.random() * 350;
            const x = Math.cos(angle) * distance;
            const y = Math.sin(angle) * distance;
            setTimeout(() => { particle.style.transform = `translate(${x}px, ${y}px) scale(0)`; particle.style.opacity = '0'; }, 100);
        }
        requestAnimationFrame(() => {
            overlay.style.opacity = '1';
            setTimeout(() => { title.style.opacity = '1'; title.style.transform = 'translateY(0) scale(1)'; }, 200);
            setTimeout(() => { bonusText.style.opacity = '1'; bonusText.style.transform = 'scale(1)'; if (navigator.vibrate) navigator.vibrate([50, 50, 100]); }, 700);
            setTimeout(() => { levelTrack.style.opacity = '1'; const bar = document.getElementById('premiumProgressBar'); if (bar) bar.style.width = '100%'; }, 1200);
        });
        setTimeout(() => { overlay.style.opacity = '0'; setTimeout(() => overlay.remove(), 500); }, 3500);
    }

    getLevelsPrice(count) {
        if (count === 1) return 5000;
        if (count === 10) return 45000;
        if (count === 50) return 200000;
        return count * 5000;
    }

    openBuyLevelsModal() {
        const modal = document.getElementById('buyLevelsModal');
        if (!modal) return;
        const balanceEl = document.getElementById('buyLevelsBalance');
        if (balanceEl) balanceEl.textContent = this.formatNumber(this.userData.dilicks || 0);
        modal.classList.add('active');
    }

    closeBuyLevelsModal() {
        const modal = document.getElementById('buyLevelsModal');
        if (modal) modal.classList.remove('active');
    }

    async buySeasonLevels(count) {
        const currentLevel = this.userData.seasonLevel || 1;
        if (currentLevel >= this.MAX_SEASON_LEVEL) { this.showToast('🏆 Максимум!', 'warning'); this.closeBuyLevelsModal(); return; }
        const actualLevels = Math.min(count, this.MAX_SEASON_LEVEL - currentLevel);
        const cost = this.getLevelsPrice(count);
        if (this.userData.dilicks < cost) { this.showToast(`❌ Нужно: ${this.formatNumber(cost)} ${this.getDilicksIcon()}`, 'error'); return; }
        this.userData.dilicks -= cost;
        this.userData.seasonLevel = currentLevel + actualLevels;
        this.userData.seasonExp = 0;
        this.updateUI();
        this.updateSeasonUI();
        await this.saveGame(true);   // покупка уровней фиксируется сразу
        this.showLevelsBoughtAnimation(actualLevels, this.userData.seasonLevel);
        this.showToast(`⬆️ +${actualLevels} уровней! Теперь LVL ${this.userData.seasonLevel}`, 'success');
        if (navigator.vibrate) navigator.vibrate([50, 30, 50, 30, 100]);
        this.closeBuyLevelsModal();
    }

    showLevelsBoughtAnimation(levelsCount, newLevel) {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:radial-gradient(circle at center,rgba(76,175,80,0.2),rgba(0,0,0,0.85));backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);z-index:99999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:20px;opacity:0;transition:opacity 0.4s ease;pointer-events:none;';
        const levelsText = document.createElement('div');
        levelsText.innerHTML = `+${levelsCount} <span style="font-size:2.5rem;">УРОВНЕЙ</span>`;
        levelsText.style.cssText = 'font-size:5rem;font-weight:900;color:#4CAF50;text-shadow:0 0 40px #4CAF50,0 0 80px rgba(76,175,80,0.6);opacity:0;transform:scale(0.3) rotate(-15deg);transition:all 0.6s cubic-bezier(0.68,-0.55,0.265,1.55);text-align:center;line-height:1;';
        const levelText = document.createElement('div');
        levelText.textContent = `LVL ${newLevel}`;
        levelText.style.cssText = 'font-size:3rem;font-weight:900;color:gold;text-shadow:0 0 30px gold;opacity:0;transform:translateY(30px);transition:all 0.6s cubic-bezier(0.68,-0.55,0.265,1.55) 0.3s;';
        overlay.appendChild(levelsText);
        overlay.appendChild(levelText);
        document.body.appendChild(overlay);
        for (let i = 0; i < 30; i++) {
            const particle = document.createElement('div');
            const size = Math.random() * 8 + 4;
            particle.style.cssText = `position:absolute;width:${size}px;height:${size}px;background:#4CAF50;border-radius:50%;top:50%;left:50%;box-shadow:0 0 15px #4CAF50;pointer-events:none;transition:all ${1 + Math.random() * 1}s cubic-bezier(0.68,-0.55,0.265,1.55);opacity:1;`;
            overlay.appendChild(particle);
            const angle = (Math.PI * 2 * i) / 30 + Math.random() * 0.5;
            const distance = 100 + Math.random() * 300;
            const x = Math.cos(angle) * distance;
            const y = Math.sin(angle) * distance;
            setTimeout(() => { particle.style.transform = `translate(${x}px, ${y}px) scale(0)`; particle.style.opacity = '0'; }, 100);
        }
        requestAnimationFrame(() => {
            overlay.style.opacity = '1';
            setTimeout(() => { levelsText.style.opacity = '1'; levelsText.style.transform = 'scale(1) rotate(0deg)'; }, 100);
            setTimeout(() => { levelText.style.opacity = '1'; levelText.style.transform = 'translateY(0)'; }, 500);
        });
        setTimeout(() => { overlay.style.opacity = '0'; setTimeout(() => overlay.remove(), 500); }, 2200);
    }

    initSeasonScroll() {
        const scrollContainer = document.getElementById('seasonTrackScroll');
        const leftBtn = document.getElementById('seasonScrollLeft');
        const rightBtn = document.getElementById('seasonScrollRight');
        if (!scrollContainer) return;
        const scrollAmount = 500;
        if (leftBtn) leftBtn.addEventListener('click', () => scrollContainer.scrollBy({ left: -scrollAmount, behavior: 'smooth' }));
        if (rightBtn) rightBtn.addEventListener('click', () => scrollContainer.scrollBy({ left: scrollAmount, behavior: 'smooth' }));
        scrollContainer.addEventListener('scroll', () => this.updateScrollButtons());
        scrollContainer.addEventListener('wheel', (e) => {
            if (e.deltaY !== 0) {
                e.preventDefault();
                scrollContainer.scrollBy({ left: e.deltaY, behavior: 'auto' });
            }
        }, { passive: false });
        this.updateScrollButtons();
    }

    initWeeklyStreakScroll() {
        const scrollContainer = document.getElementById('weeklyStreakTrackScroll');
        const leftBtn = document.getElementById('weeklyStreakScrollLeft');
        const rightBtn = document.getElementById('weeklyStreakScrollRight');
        if (!scrollContainer) return;
        const scrollAmount = 400;
        if (leftBtn) leftBtn.addEventListener('click', () => scrollContainer.scrollBy({ left: -scrollAmount, behavior: 'smooth' }));
        if (rightBtn) rightBtn.addEventListener('click', () => scrollContainer.scrollBy({ left: scrollAmount, behavior: 'smooth' }));
        scrollContainer.addEventListener('wheel', (e) => {
            if (e.deltaY !== 0) {
                e.preventDefault();
                scrollContainer.scrollBy({ left: e.deltaY, behavior: 'auto' });
            }
        }, { passive: false });
    }

    updateScrollButtons() {
        const scrollContainer = document.getElementById('seasonTrackScroll');
        const leftBtn = document.getElementById('seasonScrollLeft');
        const rightBtn = document.getElementById('seasonScrollRight');
        if (!scrollContainer || !leftBtn || !rightBtn) return;
        leftBtn.disabled = scrollContainer.scrollLeft <= 5;
        rightBtn.disabled = scrollContainer.scrollLeft >= (scrollContainer.scrollWidth - scrollContainer.clientWidth - 5);
    }    // ===== ОБМЕННИК ВАЛЮТ =====
    openExchange(from) {
        this.exchangeFrom = from;
        if (from === 'money') {
            this.exchangeTitle.innerHTML = `<img src="${this.MONEY_ICON}" style="width:32px;height:32px;border-radius:50%;vertical-align:middle;"><span style="color:gold;margin:0 8px;">→</span><img src="${this.DILICKS_ICON}" style="width:32px;height:32px;border-radius:50%;vertical-align:middle;">`;
            this.exchangeRate.innerHTML = `<span style="color:gold;font-weight:700;">500</span> <img src="${this.MONEY_ICON}" style="width:22px;height:22px;border-radius:50%;vertical-align:middle;margin:0 4px;"> <span style="color:gold;font-weight:700;">=</span> <span style="color:gold;font-weight:700;">1</span> <img src="${this.DILICKS_ICON}" style="width:22px;height:22px;border-radius:50%;vertical-align:middle;margin:0 4px;">`;
            this.exchangeInputLabel.textContent = 'Сколько золота отдаёшь:';
            this.exchangeDirection.innerHTML = `<img src="${this.MONEY_ICON}" class="exchange-currency-icon"><span class="exchange-arrow">→</span><img src="${this.DILICKS_ICON}" class="exchange-currency-icon">`;
            this.exchangeInput.placeholder = 'Золото';
            this.exchangeBalanceFrom.innerHTML = `${this.formatNumber(this.userData.money)} <img src="${this.MONEY_ICON}" style="width:18px;height:18px;border-radius:50%;vertical-align:middle;margin-left:4px;">`;
        } else {
            this.exchangeTitle.innerHTML = `<img src="${this.DILICKS_ICON}" style="width:32px;height:32px;border-radius:50%;vertical-align:middle;"><span style="color:gold;margin:0 8px;">→</span><img src="${this.MONEY_ICON}" style="width:32px;height:32px;border-radius:50%;vertical-align:middle;">`;
            this.exchangeRate.innerHTML = `<span style="color:gold;font-weight:700;">1</span> <img src="${this.DILICKS_ICON}" style="width:22px;height:22px;border-radius:50%;vertical-align:middle;margin:0 4px;"> <span style="color:gold;font-weight:700;">=</span> <span style="color:gold;font-weight:700;">500</span> <img src="${this.MONEY_ICON}" style="width:22px;height:22px;border-radius:50%;vertical-align:middle;margin:0 4px;">`;
            this.exchangeInputLabel.textContent = 'Сколько диликов отдаёшь:';
            this.exchangeDirection.innerHTML = `<img src="${this.DILICKS_ICON}" class="exchange-currency-icon"><span class="exchange-arrow">→</span><img src="${this.MONEY_ICON}" class="exchange-currency-icon">`;
            this.exchangeInput.placeholder = 'Дилики';
            this.exchangeBalanceFrom.innerHTML = `${this.formatNumber(this.userData.dilicks)} <img src="${this.DILICKS_ICON}" style="width:18px;height:18px;border-radius:50%;vertical-align:middle;margin-left:4px;">`;
        }
        this.exchangeInput.value = '';
        this.updateExchangePreview();
        this.exchangeModal.classList.add('active');
    }

    closeExchange() {
        this.exchangeModal.classList.remove('active');
        this.exchangeInput.value = '';
        this.exchangeResultValue.innerHTML = '0';
    }

    updateExchangePreview() {
        const amount = parseFloat(this.exchangeInput.value) || 0;
        let result = 0, icon = '';
        if (this.exchangeFrom === 'money') { result = amount / 500; icon = `<img src="${this.DILICKS_ICON}" class="exchange-result-icon">`; }
        else { result = amount * 500; icon = `<img src="${this.MONEY_ICON}" class="exchange-result-icon">`; }
        let formatted;
        if (this.exchangeFrom === 'money') formatted = result === Math.floor(result) ? this.formatNumber(result) : this.formatNumber(result);
        else formatted = this.formatNumber(Math.floor(result));
        this.exchangeResultValue.innerHTML = `${formatted} ${icon}`;
        if (this.exchangeFrom === 'money') {
            if (amount > this.userData.money) { this.exchangeConfirmBtn.disabled = true; this.exchangeConfirmBtn.textContent = '❌ НЕДОСТАТОЧНО ЗОЛОТА'; }
            else if (amount <= 0) { this.exchangeConfirmBtn.disabled = true; this.exchangeConfirmBtn.textContent = 'ВВЕДИ СУММУ'; }
            else { this.exchangeConfirmBtn.disabled = false; this.exchangeConfirmBtn.textContent = 'ОБМЕНЯТЬ'; }
        } else {
            if (amount > this.userData.dilicks) { this.exchangeConfirmBtn.disabled = true; this.exchangeConfirmBtn.textContent = '❌ НЕДОСТАТОЧНО ДИЛИКОВ'; }
            else if (amount <= 0) { this.exchangeConfirmBtn.disabled = true; this.exchangeConfirmBtn.textContent = 'ВВЕДИ СУММУ'; }
            else { this.exchangeConfirmBtn.disabled = false; this.exchangeConfirmBtn.textContent = 'ОБМЕНЯТЬ'; }
        }
    }

    async confirmExchange() {
        const amount = parseFloat(this.exchangeInput.value) || 0;
        if (amount <= 0) { this.showToast('❌ Введи корректную сумму', 'error'); return; }
        if (this.exchangeFrom === 'money') {
            if (amount > this.userData.money) { this.showToast('❌ Недостаточно золота!', 'error'); return; }
            const dilicksToGive = amount / 500;
            this.userData.money -= amount;
            this.userData.dilicks += dilicksToGive;
            this.showToast(`✔ Обменяно ${this.formatNumber(amount)} ${this.getMoneyIcon()} на ${this.formatNumber(dilicksToGive)} ${this.getDilicksIcon()}`, 'success');
        } else {
            if (amount > this.userData.dilicks) { this.showToast('❌ Недостаточно диликов!', 'error'); return; }
            const moneyToGive = Math.floor(amount * 500);
            this.userData.dilicks -= amount;
            this.userData.money += moneyToGive;
            this.showToast(`✔ Обменяно ${this.formatNumber(amount)} ${this.getDilicksIcon()} на ${this.formatNumber(moneyToGive)} ${this.getMoneyIcon()}`, 'success');
        }
        this.updateUI();
        await this.saveGame();
        this.checkAchievements();
        if (this.exchangeModal.classList.contains('active')) {
            if (this.exchangeFrom === 'money') {
                this.exchangeBalanceFrom.innerHTML = `${this.formatNumber(this.userData.money)} <img src="${this.MONEY_ICON}" style="width:18px;height:18px;border-radius:50%;vertical-align:middle;margin-left:4px;">`;
            } else {
                this.exchangeBalanceFrom.innerHTML = `${this.formatNumber(this.userData.dilicks)} <img src="${this.DILICKS_ICON}" style="width:18px;height:18px;border-radius:50%;vertical-align:middle;margin-left:4px;">`;
            }
            this.exchangeInput.value = '';
            this.updateExchangePreview();
        }
    }

    // ===== ИВЕНТЫ =====
    showEventsList() {
        const eventsList = document.getElementById('eventsList');
        const halloweenContent = document.getElementById('halloweenContent');
        const wheelContent = document.getElementById('wheelContent');
        if (eventsList) eventsList.style.display = 'block';
        if (halloweenContent) halloweenContent.style.display = 'none';
        if (wheelContent) wheelContent.style.display = 'none';
        if (this.wheel) this.wheel.stopSkipTicker();
    }

    // Хэллоуин-ивент: только копилка и таблица лидеров.
    showHalloweenEvent() {
        const eventsList = document.getElementById('eventsList');
        const halloweenContent = document.getElementById('halloweenContent');
        const wheelContent = document.getElementById('wheelContent');
        if (eventsList) eventsList.style.display = 'none';
        if (halloweenContent) halloweenContent.style.display = 'block';
        if (wheelContent) wheelContent.style.display = 'none';
        if (this.wheel) this.wheel.stopSkipTicker();
        this.updateHalloweenUI();
        this.renderHalloweenRewards();
        this.updateHalloweenTop();
    }

    showWheelEvent() {
        const eventsList = document.getElementById('eventsList');
        const halloweenContent = document.getElementById('halloweenContent');
        const wheelContent = document.getElementById('wheelContent');
        if (eventsList) eventsList.style.display = 'none';
        if (halloweenContent) halloweenContent.style.display = 'none';
        if (wheelContent) wheelContent.style.display = 'block';
        if (!this.wheel) this.wheel = new WheelOfFortune(this);
        // Если обнова переключилась, пока колесо было закрыто — обновим тему
        // и перерисуем колесо по новому набору секторов.
        this.wheel.applyUpdateTheme();
        // Проверяем, не истёк ли купленный пропуск
        this.wheel.updateSkipBtn();
        this.wheel.startSkipTicker();
    }

    initEventsPage() {
        const eventsUsername = document.getElementById('eventsUsername');
        const eventsDilicks = document.getElementById('eventsDilicks');
        const eventsMoney = document.getElementById('eventsMoney');
        const eventsLogoutBtn = document.getElementById('eventsLogoutBtn');
        if (eventsUsername && this.userData) eventsUsername.textContent = this.userData.settings?.displayName || this.userData.username;
        if (eventsDilicks && this.userData) eventsDilicks.textContent = this.formatNumber(this.userData.dilicks || 0);
        if (eventsMoney && this.userData) eventsMoney.textContent = this.formatNumber(this.userData.money || 0);
        if (eventsLogoutBtn) eventsLogoutBtn.addEventListener('click', () => this.logout());
        const userId = localStorage.getItem('userId');
        if (userId) {
            firebase.database().ref('users/' + userId).on('value', (snapshot) => {
                const userData = snapshot.val();
                if (userData && eventsUsername) {
                    eventsUsername.textContent = userData.settings?.displayName || userData.username;
                    if (eventsDilicks) eventsDilicks.textContent = this.formatNumber(userData.dilicks || 0);
                    if (eventsMoney) eventsMoney.textContent = this.formatNumber(userData.money || 0);
                }
            });
        }
        this.updateEventsTimers();
        const halloweenCard = document.getElementById('halloweenEventCard');
        const wheelCard = document.getElementById('wheelEventCard');
        const backToEvents = document.getElementById('halloweenBackBtn');
        const backFromWheel = document.getElementById('wheelBackBtn');
        if (halloweenCard) halloweenCard.addEventListener('click', () => this.showHalloweenEvent());
        if (wheelCard) wheelCard.addEventListener('click', () => this.showWheelEvent());
        if (backToEvents) backToEvents.addEventListener('click', () => this.showEventsList());
        if (backFromWheel) backFromWheel.addEventListener('click', () => this.showEventsList());
    }

    updateEventsTimers() {
        const eventsRef = firebase.database().ref('events');
        const formatTimeRemaining = (endTime) => {
            const remaining = Math.max(0, endTime - Date.now());
            if (remaining <= 0) return null;
            const days = Math.floor(remaining / (1000 * 60 * 60 * 24));
            const hours = Math.floor((remaining % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
            if (days > 0) return `${days}д ${hours}ч ${minutes}м`;
            if (hours > 0) return `${hours}ч ${minutes}м`;
            return `${minutes}м`;
        };
        eventsRef.child('halloween').on('value', (snapshot) => {
            const data = snapshot.val();
            const timerEl = document.getElementById('halloweenTimer');
            const statusEl = document.getElementById('halloweenStatus');
            const cardEl = document.getElementById('halloweenEventCard');
            if (data && data.active === true) {
                const timeLeft = data.endTime ? formatTimeRemaining(data.endTime) : null;
                if (data.endTime && timeLeft === null) {
                    if (timerEl) timerEl.textContent = 'Ивент завершён';
                    if (statusEl) { statusEl.textContent = 'ЗАВЕРШЁН'; statusEl.className = 'event-status ended'; }
                    if (cardEl) { cardEl.style.opacity = '0.6'; cardEl.classList.add('disabled'); }
                } else {
                    if (timerEl) timerEl.textContent = timeLeft || 'Бессрочно';
                    if (statusEl) { statusEl.textContent = 'АКТИВЕН'; statusEl.className = 'event-status active'; }
                    if (cardEl) { cardEl.style.opacity = '1'; cardEl.classList.remove('disabled'); }
                }
            } else {
                if (timerEl) timerEl.textContent = 'Не активен';
                if (statusEl) { statusEl.textContent = 'НЕ АКТИВЕН'; statusEl.className = 'event-status ended'; }
                if (cardEl) { cardEl.style.opacity = '0.5'; cardEl.classList.add('disabled'); }
            }
        });
        eventsRef.child('wheelEvent').on('value', (snapshot) => {
            const data = snapshot.val();
            const timerEl = document.getElementById('wheelTimer');
            const statusEl = document.getElementById('wheelStatus');
            const cardEl = document.getElementById('wheelEventCard');
            if (data && data.active === true && data.endTime) {
                const timeLeft = formatTimeRemaining(data.endTime);
                if (timeLeft === null) {
                    if (timerEl) timerEl.textContent = 'Ивент завершён';
                    if (statusEl) { statusEl.textContent = 'ЗАВЕРШЁН'; statusEl.className = 'event-status ended'; }
                    if (cardEl) { cardEl.style.opacity = '0.6'; cardEl.classList.add('disabled'); }
                } else {
                    if (timerEl) timerEl.textContent = timeLeft;
                    if (statusEl) { statusEl.textContent = 'АКТИВЕН'; statusEl.className = 'event-status active'; }
                    if (cardEl) { cardEl.style.opacity = '1'; cardEl.classList.remove('disabled'); }
                }
            } else {
                if (timerEl) timerEl.textContent = 'Не активен';
                if (statusEl) { statusEl.textContent = 'НЕ АКТИВЕН'; statusEl.className = 'event-status ended'; }
                if (cardEl) { cardEl.style.opacity = '0.5'; cardEl.classList.add('disabled'); }
            }
        });
    }

    // ===== Квесты и задания =====
    // Раскрытые заглушки: 3 случайных задания из пула, сброс раз в сутки.
    // Ежедневные квесты удалены — методы-заглушки для совместимости
    checkAndResetQuests() { }

    updateQuestProgress(type, amount = 1) { }

    renderQuestsCard() { }

    _timeUntilMidnight() { return ''; }

    startQuestRefreshTimer() { }

    // Скорость автокликера (монет/сек) для оффлайн-дохода
    getAutoClickerRate() {
        if (!this.userData.autoClickerLevel) return 0;
        const skinMultipliers = this.getSkinMultipliers();
        const skinMul = skinMultipliers[this.userData.currentSkin] || 1;
        const rechargeBonus = (this.userData.rechargeBonus || 0) * 0.1;
        return this.userData.autoClickerLevel * this.userData.clickPower * skinMul * (1 + rechargeBonus);
    }

    getDilicksIcon() { return `<img src="${this.DILICKS_ICON}" onerror="this.onerror=null;this.src='${this.DILICKS_ICON_REMOTE}';" style="width: 16px; height: 16px; border-radius: 50%; vertical-align: middle;">`; }
    getMoneyIcon() { return `<img src="${this.MONEY_ICON}" onerror="this.onerror=null;this.src='${this.MONEY_ICON_REMOTE}';" style="width: 16px; height: 16px; border-radius: 50%; vertical-align: middle;">`; }

    initHalloweenEvent() {
        const eventsRef = firebase.database().ref('events/halloween');
        eventsRef.on('value', (snapshot) => {
            const data = snapshot.val() || {};
            this.halloweenEventActive = data.active === true;
            this.halloweenGoal = Number(data.goal) || 1000000;
            // Рисуем копилку прямо из пришедших данных: раньше на каждое
            // изменение (а копилка пишется каждые 5 секунд) шёл лишний once().
            this.renderHalloweenPool(data);
        });
        setInterval(() => {
            const el = document.getElementById('halloweenContent');
            if (el && el.style.display === 'block') this.updateHalloweenTop();
        }, 10000);
    }

    // ===== МЕМ-КОИН DMC =====
    // Курс двигают сами сделки: покупки поднимают цену, продажи опускают.
    // Админ задаёт только стартовую/новую цену целым числом и может закрыть
    // монету — тогда банк (cap) и все DMC сгорают.
    initMemecoin() {
        if (this._mcDbReady) return;
        // Кнопки и поля вкладки должны работать даже без Firebase —
        // иначе при сбое сети вкладка была бы мёртвой.
        this.bindMemecoinEvents();
        try {
            if (typeof firebase === 'undefined' || !firebase.database) return;
        } catch (e) {
            console.warn('Мем-коин: Firebase недоступен', e);
            return;
        }
        this._mcDbReady = true;

        // Слушаем все возможные пути: админка может писать в любой из них,
        // если корневой /memecoin закрыт правилами. Побеждает свежий updatedAt.
        this.mcPaths.forEach((path) => {
            firebase.database().ref(path).on('value', (snapshot) => {
                const raw = snapshot.val();
                if (!raw || typeof raw !== 'object') return;
                const incoming = this._normalizeMemecoin(raw);
                const current = this.memecoinState || this._normalizeMemecoin(null);
                if (incoming.updatedAt < current.updatedAt) return;
                if (incoming.updatedAt === current.updatedAt && this.mcPath && this.mcPath !== path) return;
                this.mcPath = path;
                this._applyMemecoinSnapshot(incoming, raw);
            }, (error) => console.warn(`Мем-коин: путь /${path} недоступен`, error));
        });
    }

    _applyMemecoinSnapshot(state, raw) {
        this.memecoinState = state;
        // Админ сжёг монету (закрыл её) — у игрока могли остаться DMC
        // в памяти открытой вкладки. Обнуляем и сразу фиксируем в базе,
        // иначе следующее автосохранение вернуло бы сожжённые монеты.
        const burnedAt = Number(state.burnedAt) || Number(raw && raw.burnedAt) || 0;
        const known = Number(this.userData && this.userData.memecoinBurnedAt) || 0;
        if (this.userData && burnedAt > known) {
            this.userData.memecoin = 0;
            this.userData.memecoinTrades = [];
            this.userData.memecoinBurnedAt = burnedAt;
            this.renderMemecoinHistory();
            this.saveGame(true);
        }
        this.renderMemecoin();
    }

    // Транзакция по узлу мем-коина с перебором путей: если путь закрыт
    // правилами или пуст — пробуем следующий.
    async _mcTransaction(updater) {
        if (typeof firebase === 'undefined' || !firebase.database) {
            throw new Error('Firebase недоступен');
        }
        const order = this.mcPath
            ? [this.mcPath, ...this.mcPaths.filter((p) => p !== this.mcPath)]
            : this.mcPaths.slice();
        let lastError = null;
        for (const path of order) {
            try {
                const ref = firebase.database().ref(path);
                const result = await ref.transaction(updater);
                if (result.committed) {
                    this.mcPath = path;
                    return result;
                }
                // Данные на пути есть, но транзакция отклонена бизнес-правилом
                // (монета выключена, банк пуст и т.п.) — другие пути не помогут.
                if (result.snapshot && result.snapshot.exists()) return result;
            } catch (error) {
                lastError = error;
                console.warn(`Мем-коин: запись в /${path} не удалась`, error);
            }
        }
        throw lastError || new Error('Нет доступного пути для записи');
    }

    bindMemecoinEvents() {
        const tab = document.getElementById('memecoin');
        if (!tab || tab.dataset.mcBound === '1') return;
        tab.dataset.mcBound = '1';

        tab.querySelectorAll('[data-mc-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const pane = btn.dataset.mcTab;
                tab.querySelectorAll('[data-mc-tab]').forEach((b) => b.classList.toggle('active', b === btn));
                const buyPane = document.getElementById('mcBuyPane');
                const sellPane = document.getElementById('mcSellPane');
                if (buyPane) buyPane.style.display = pane === 'buy' ? 'block' : 'none';
                if (sellPane) sellPane.style.display = pane === 'sell' ? 'block' : 'none';
            });
        });

        const buyInput = document.getElementById('mcBuyInput');
        const sellInput = document.getElementById('mcSellInput');
        if (buyInput) buyInput.addEventListener('input', () => this.updateMemecoinPreviews());
        if (sellInput) sellInput.addEventListener('input', () => this.updateMemecoinPreviews());

        tab.querySelectorAll('[data-mc-buy]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (!buyInput) return;
                const v = btn.dataset.mcBuy;
                buyInput.value = v === 'all' ? Math.max(0, Math.floor(this.userData?.money || 0)) : v;
                this.updateMemecoinPreviews();
            });
        });
        tab.querySelectorAll('[data-mc-sell]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (!sellInput) return;
                const holdings = Math.max(0, Math.floor(this.userData?.memecoin || 0));
                const pct = Math.max(1, Math.min(100, Number(btn.dataset.mcSell) || 0));
                sellInput.value = Math.floor(holdings * pct / 100);
                this.updateMemecoinPreviews();
            });
        });

        const buyBtn = document.getElementById('mcBuyBtn');
        const sellBtn = document.getElementById('mcSellBtn');
        const clearBtn = document.getElementById('mcClearHistory');
        if (buyBtn) buyBtn.addEventListener('click', () => this.buyMemecoin());
        if (sellBtn) sellBtn.addEventListener('click', () => this.sellMemecoin());
        if (clearBtn) clearBtn.addEventListener('click', () => this.clearMemecoinHistory());

        window.addEventListener('resize', () => {
            if (tab.classList.contains('active')) this.renderMemecoinChart();
        }, { passive: true });
    }

    _normalizeMemecoin(data) {
        const src = (data && typeof data === 'object') ? data : {};
        let history = [];
        if (Array.isArray(src.history)) history = src.history;
        else if (src.history && typeof src.history === 'object') history = Object.values(src.history);
        history = history
            .map((p) => ({
                t: Number(p && p.t) || 0,
                p: Math.max(0, Math.floor(Number(p && p.p) || 0)),
                v: Math.max(0, Math.floor(Number(p && p.v) || 0))
            }))
            .filter((p) => p.p > 0)
            .sort((a, b) => a.t - b.t)
            .slice(-80);
        return {
            enabled: src.enabled === true,
            price: Math.max(0, Math.floor(Number(src.price) || 0)),
            bank: Math.max(0, Math.floor(Number(src.bank) || 0)),
            supply: Math.max(0, Math.floor(Number(src.supply) || 0)),
            history,
            burnedAt: Number(src.burnedAt) || 0,
            updatedAt: Number(src.updatedAt) || 0
        };
    }

    _pushMemecoinHistory(history, price, volume) {
        let arr = Array.isArray(history) ? history.slice()
            : (history && typeof history === 'object' ? Object.values(history) : []);
        arr = arr
            .map((p) => ({
                t: Number(p && p.t) || 0,
                p: Math.max(0, Math.floor(Number(p && p.p) || 0)),
                v: Math.max(0, Math.floor(Number(p && p.v) || 0))
            }))
            .filter((p) => p.p > 0)
            .sort((a, b) => a.t - b.t);
        const last = arr[arr.length - 1];
        const now = Date.now();
        const vol = Math.max(0, Math.floor(Number(volume) || 0));
        if (last && last.p === price && now - last.t <= 5 * 60 * 1000) {
            // Цена не сдвинулась (например, уже минимум) — просто копим объём
            last.v += vol;
        } else if (!last || last.p !== price || now - last.t > 5 * 60 * 1000) {
            arr.push({ t: now, p: price, v: vol });
        }
        return arr.slice(-80);
    }

    // Чем крупнее сделка относительно банка/оборота, тем сильнее сдвиг цены.
    // Логарифм не даёт одному игроку разогнать курс до небес за одну покупку.
    _calcMemecoinPrice(price, bank, supply, money, isBuy) {
        const p = Math.max(1, Math.floor(Number(price) || 1));
        const depth = Math.max(1000, Math.max(0, bank) + p * Math.max(0, supply));
        const impact = Math.min(0.35, Math.log1p(Math.max(0, money) / depth) * 0.12);
        const delta = Math.max(1, Math.round(p * impact));
        return Math.max(1, isBuy ? p + delta : p - delta);
    }

    renderMemecoin() {
        if (!this.userData) return;
        const m = this.memecoinState || this._normalizeMemecoin(null);
        const price = Math.max(0, Math.floor(m.price || 0));
        const bank = Math.max(0, Math.floor(m.bank || 0));
        const supply = Math.max(0, Math.floor(m.supply || 0));
        const coins = Math.max(0, Math.floor(this.userData.memecoin || 0));
        const value = coins * price;
        const cap = price * supply;

        const status = document.getElementById('mcStatus');
        const statusText = document.getElementById('mcStatusText');
        if (status) status.className = 'mc-pill ' + (m.enabled ? 'on' : 'off');
        if (statusText) statusText.textContent = m.enabled ? 'монета включена' : 'монета выключена';

        const priceEl = document.getElementById('mcPrice');
        if (priceEl) priceEl.textContent = price ? this.formatNumber(price) : '—';
        const changeEl = document.getElementById('mcPriceChange');
        if (changeEl) {
            changeEl.className = 'mc-s';
            const hist = m.history || [];
            const prev = hist.length >= 2 ? hist[hist.length - 2].p : 0;
            if (price && prev) {
                const diff = price - prev;
                const pct = prev ? Math.abs(diff / prev * 100) : 0;
                changeEl.textContent = `${diff >= 0 ? '▲' : '▼'} ${pct.toFixed(1)}% к прошлой сделке`;
                changeEl.classList.add(diff >= 0 ? 'up' : 'down');
            } else {
                changeEl.textContent = '—';
            }
        }

        const myCoinsEl = document.getElementById('mcMyCoins');
        if (myCoinsEl) myCoinsEl.textContent = this.formatNumber(coins) + ' DMC';
        const myValueEl = document.getElementById('mcMyValue');
        if (myValueEl) myValueEl.textContent = `≈ ${this.formatNumber(value)} монет`;
        const myMoneyEl = document.getElementById('mcMyMoney');
        if (myMoneyEl) myMoneyEl.textContent = this.formatNumber(this.userData.money || 0);
        const poolEl = document.getElementById('mcPool');
        if (poolEl) poolEl.textContent = this.formatNumber(bank);
        const supplyEl = document.getElementById('mcSupply');
        if (supplyEl) supplyEl.textContent = `${this.formatNumber(supply)} DMC · кап ${this.formatNumber(cap)}`;

        const chartPrice = document.getElementById('mcChartPrice');
        if (chartPrice) chartPrice.textContent = price ? this.formatNumber(price) + ' за DMC' : '—';

        const offline = document.getElementById('mcOffline');
        const trade = document.getElementById('mcTrade');
        if (offline) offline.style.display = m.enabled ? 'none' : 'block';
        if (trade) trade.style.display = m.enabled ? 'block' : 'none';

        const buyBtn = document.getElementById('mcBuyBtn');
        const sellBtn = document.getElementById('mcSellBtn');
        if (buyBtn) buyBtn.disabled = !m.enabled || this._mcBusy;
        if (sellBtn) sellBtn.disabled = !m.enabled || this._mcBusy;

        this.updateMemecoinPreviews();
        this.renderMemecoinHistory();
        this.renderMemecoinChart();
    }

    updateMemecoinPreviews() {
        const m = this.memecoinState || this._normalizeMemecoin(null);
        const price = Math.max(0, Math.floor(m.price || 0));
        const bank = Math.max(0, Math.floor(m.bank || 0));
        const holdings = Math.max(0, Math.floor(this.userData?.memecoin || 0));
        const buyInput = document.getElementById('mcBuyInput');
        const buyPreview = document.getElementById('mcBuyPreview');
        const budget = Math.max(0, Math.floor(Number(buyInput?.value) || 0));
        if (buyPreview) {
            const coins = price > 0 ? Math.floor(budget / price) : 0;
            buyPreview.textContent = coins > 0 ? `${this.formatNumber(coins)} DMC` : '0 DMC';
        }

        const sellInput = document.getElementById('mcSellInput');
        const sellPreview = document.getElementById('mcSellPreview');
        const requested = Math.max(0, Math.floor(Number(sellInput?.value) || 0));
        if (sellPreview) {
            const maxByBank = price > 0 ? Math.floor(bank / price) : 0;
            const canSell = Math.min(requested, holdings, maxByBank);
            sellPreview.textContent = canSell > 0 ? `${this.formatNumber(canSell)} монет` : '0 монет';
            if (requested > 0 && maxByBank < Math.min(requested, holdings)) {
                sellPreview.textContent += ` (в банке максимум ${this.formatNumber(maxByBank)} DMC)`;
            }
        }
    }

    renderMemecoinHistory() {
        const list = document.getElementById('mcHistory');
        if (!list) return;
        const trades = Array.isArray(this.userData?.memecoinTrades) ? this.userData.memecoinTrades : [];
        if (!trades.length) {
            list.innerHTML = '<div class="mc-empty">Сделок пока нет — купи или продай DMC</div>';
            return;
        }
        list.innerHTML = trades.slice(0, 40).map((t) => {
            const isBuy = t.type === 'buy';
            return `<div class="mc-row ${isBuy ? 'buy' : 'sell'}">
                <div class="mc-row-ic">${isBuy ? '🟢' : '🔴'}</div>
                <div class="mc-row-main">
                    <div class="mc-row-t">${isBuy ? 'Куплено' : 'Продано'} ${this.formatNumber(t.coins || 0)} DMC</div>
                    <div class="mc-row-s">по ${this.formatNumber(t.price || 0)} · ${this._formatMemecoinDate(t.t)}</div>
                </div>
                <div class="mc-row-v">${isBuy ? '−' : '+'}${this.formatNumber(t.money || 0)}</div>
            </div>`;
        }).join('');
    }

    // ===== ГРАФИК DMC =====
    // Основной вариант — свечи lightweight-charts (как на бирже): рост зелёный,
    // падение красный, снизу объём сделок, работает зум колесом и перетаскивание.
    // Если библиотека не загрузилась (нет сети/CDN) — рисуем простую линию на canvas.
    renderMemecoinChart() {
        const mount = document.getElementById('mcChart');
        if (!mount) return;
        if (typeof LightweightCharts !== 'undefined' && LightweightCharts.createChart) {
            if (!this._ensureMemecoinChart(mount)) return;
            this._syncMemecoinChart();
            return;
        }
        this._drawMemecoinFallbackChart(mount);
    }

    _ensureMemecoinChart(mount) {
        const w = mount.clientWidth;
        const h = mount.clientHeight;
        if (!w || !h) return false;   // вкладка скрыта — создадим, когда откроется
        if (this._mcChart) {
            this._mcChart.applyOptions({ width: w, height: h });
            return true;
        }
        mount.innerHTML = '';
        const chart = LightweightCharts.createChart(mount, {
            width: w,
            height: h,
            layout: {
                background: { type: 'solid', color: 'transparent' },
                textColor: 'rgba(255,255,255,.55)'
            },
            grid: {
                vertLines: { color: 'rgba(255,255,255,.06)' },
                horzLines: { color: 'rgba(255,255,255,.06)' }
            },
            crosshair: {
                mode: LightweightCharts.CrosshairMode.Normal,
                vertLine: { color: 'rgba(255,215,0,.4)', labelBackgroundColor: '#ffd700' },
                horzLine: { color: 'rgba(255,215,0,.4)', labelBackgroundColor: '#ffd700' }
            },
            rightPriceScale: { borderColor: 'rgba(255,255,255,.1)', scaleMargins: { top: 0.1, bottom: 0.2 } },
            timeScale: { borderColor: 'rgba(255,255,255,.1)', timeVisible: true, secondsVisible: true },
            watermark: {
                visible: true, fontSize: 44, horzAlign: 'center', vertAlign: 'center',
                color: 'rgba(255,255,255,0.03)', text: 'DMC'
            },
            localization: {
                priceFormatter: (p) => this.formatNumber(Math.round(p))
            }
        });
        const candleSeries = chart.addCandlestickSeries({
            upColor: '#0ECB81', downColor: '#F6465D', borderVisible: false,
            wickUpColor: '#0ECB81', wickDownColor: '#F6465D',
            priceFormat: { type: 'price', precision: 0, minMove: 1 }
        });
        const volumeSeries = chart.addHistogramSeries({
            priceFormat: { type: 'volume' },
            priceScaleId: ''
        });
        volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

        this._mcChart = chart;
        this._mcCandleSeries = candleSeries;
        this._mcVolumeSeries = volumeSeries;
        this._mcLastCandleCount = -1;
        return true;
    }

    _syncMemecoinChart() {
        if (!this._mcChart || !this._mcCandleSeries) return;
        const m = this.memecoinState || this._normalizeMemecoin(null);
        const { candles, volumes } = this._mcBuildCandles(m.history, m.price);
        // Подпись данных: если ничего не изменилось (обычный ререндер вкладки),
        // setData не трогаем — иначе сбрасывался бы зум и прокрутка графика.
        const sig = candles.length + ':' + (candles.length ? candles[candles.length - 1].close : 0)
            + ':' + (volumes.length ? volumes[volumes.length - 1].value : 0);
        if (sig === this._mcDataSig) return;
        this._mcDataSig = sig;
        this._mcCandleSeries.setData(candles);
        if (this._mcVolumeSeries) this._mcVolumeSeries.setData(volumes);
        // Подгоняем масштаб только когда количество свечей изменилось (новая сделка)
        if (this._mcLastCandleCount !== candles.length) {
            this._mcChart.timeScale().fitContent();
            this._mcLastCandleCount = candles.length;
        }
    }

    // История хранит точки цены {t, p, v}. Превращаем их в свечи: open — прошлая
    // цена, close — новая, high/low — между ними, объём — сумма сделок в секунду.
    _mcBuildCandles(history, fallbackPrice) {
        let pts = (Array.isArray(history) ? history : [])
            .map((p) => ({
                t: Number(p && p.t) || 0,
                p: Math.max(1, Math.floor(Number(p && p.p) || 0)),
                v: Math.max(0, Math.floor(Number(p && p.v) || 0))
            }))
            .filter((p) => p.p > 0)
            .sort((a, b) => a.t - b.t);
        if (!pts.length) {
            const price = Math.max(1, Math.floor(Number(fallbackPrice) || 1));
            pts = [{ t: Date.now(), p: price, v: 0 }];
        }
        const candles = [];
        const volumes = [];
        let prevPrice = null;
        for (const pt of pts) {
            const time = Math.max(1, Math.floor(pt.t / 1000));
            const open = prevPrice == null ? pt.p : prevPrice;
            const close = pt.p;
            const last = candles[candles.length - 1];
            if (last && last.time === time) {
                last.close = close;
                last.high = Math.max(last.high, open, close);
                last.low = Math.min(last.low, open, close);
                if (volumes.length) volumes[volumes.length - 1].value += pt.v;
            } else {
                candles.push({ time, open, high: Math.max(open, close), low: Math.min(open, close), close });
                volumes.push({
                    time,
                    value: pt.v,
                    color: close >= open ? 'rgba(14,203,129,0.45)' : 'rgba(246,70,93,0.45)'
                });
            }
            prevPrice = close;
        }
        return { candles, volumes };
    }

    _drawMemecoinFallbackChart(mount) {
        let canvas = mount.querySelector('canvas.mc-fallback');
        if (!canvas) {
            mount.innerHTML = '';
            canvas = document.createElement('canvas');
            canvas.className = 'mc-fallback';
            mount.appendChild(canvas);
        }
        const rect = mount.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const W = Math.max(1, Math.floor(rect.width));
        const H = Math.max(1, Math.floor(rect.height));
        const pxW = Math.floor(W * dpr);
        const pxH = Math.floor(H * dpr);
        if (canvas.width !== pxW || canvas.height !== pxH) {
            canvas.width = pxW;
            canvas.height = pxH;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);

        const m = this.memecoinState || this._normalizeMemecoin(null);
        let pts = (m.history || []).map((p) => ({ t: p.t, p: Math.max(1, Math.floor(p.p)) }));
        if (!pts.length) {
            const current = Math.max(1, Math.floor(m.price || 1));
            pts = [{ t: Date.now() - 1, p: current }, { t: Date.now(), p: current }];
        }
        if (pts.length === 1) pts = [pts[0], { t: pts[0].t + 1, p: pts[0].p }];

        const pad = { l: 46, r: 16, t: 18, b: 24 };
        const plotW = Math.max(1, W - pad.l - pad.r);
        const plotH = Math.max(1, H - pad.t - pad.b);
        let minP = Math.min(...pts.map((p) => p.p));
        let maxP = Math.max(...pts.map((p) => p.p));
        if (minP === maxP) {
            const spread = Math.max(1, Math.round(minP * 0.04));
            minP = Math.max(0, minP - spread);
            maxP = maxP + spread;
        }
        const range = Math.max(1, maxP - minP);
        const xAt = (i) => pad.l + (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * plotW);
        const yAt = (p) => pad.t + (1 - (p - minP) / range) * plotH;

        ctx.lineWidth = 1;
        ctx.font = '10px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
        ctx.textBaseline = 'middle';
        for (let i = 0; i <= 3; i++) {
            const y = pad.t + (plotH / 3) * i;
            ctx.strokeStyle = 'rgba(255,255,255,0.07)';
            ctx.beginPath();
            ctx.moveTo(pad.l, y);
            ctx.lineTo(W - pad.r, y);
            ctx.stroke();
            const val = Math.round(maxP - (range / 3) * i);
            ctx.fillStyle = 'rgba(255,255,255,0.34)';
            ctx.textAlign = 'right';
            ctx.fillText(this.formatNumber(val), pad.l - 8, y);
        }

        const lineColor = m.enabled ? '#ffd700' : 'rgba(255,255,255,0.35)';
        const fillTop = m.enabled ? 'rgba(255, 215, 0, 0.20)' : 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.moveTo(xAt(0), yAt(pts[0].p));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(xAt(i), yAt(pts[i].p));
        ctx.lineTo(xAt(pts.length - 1), H - pad.b);
        ctx.lineTo(xAt(0), H - pad.b);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
        grad.addColorStop(0, fillTop);
        grad.addColorStop(1, 'rgba(255, 215, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(xAt(0), yAt(pts[0].p));
        for (let i = 1; i < pts.length; i++) ctx.lineTo(xAt(i), yAt(pts[i].p));
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.shadowColor = m.enabled ? 'rgba(255, 215, 0, 0.65)' : 'transparent';
        ctx.shadowBlur = m.enabled ? 10 : 0;
        ctx.stroke();
        ctx.shadowBlur = 0;

        const lastX = xAt(pts.length - 1);
        const lastY = yAt(pts[pts.length - 1].p);
        ctx.beginPath();
        ctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
        ctx.fillStyle = lineColor;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(lastX, lastY, 7, 0, Math.PI * 2);
        ctx.strokeStyle = m.enabled ? 'rgba(255, 215, 0, 0.35)' : 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }

    async buyMemecoin() {
        if (this._mcBusy) return;
        const m = this.memecoinState || this._normalizeMemecoin(null);
        if (!m.enabled) return this.showToast('❌ Монета сейчас выключена', 'error');
        if (!this._mcDbReady) return this.showToast('❌ Нет связи с базой', 'error');
        const input = document.getElementById('mcBuyInput');
        const budget = Math.max(0, Math.floor(Number(input?.value) || 0));
        if (budget <= 0) return this.showToast('❌ Укажи, сколько монет игры потратить', 'error');
        if (budget > (this.userData.money || 0)) return this.showToast('❌ Недостаточно монет игры', 'error');

        this._mcBusy = true;
        this.renderMemecoin();
        let final = null;
        try {
            const result = await this._mcTransaction((cur) => {
                if (!cur || cur.enabled !== true) return;
                const price = Math.max(1, Math.floor(Number(cur.price) || 1));
                const coins = Math.floor(budget / price);
                if (coins <= 0) return;
                const spent = coins * price;
                const bank = Math.max(0, Math.floor(Number(cur.bank) || 0));
                const supply = Math.max(0, Math.floor(Number(cur.supply) || 0));
                const nextPrice = this._calcMemecoinPrice(price, bank, supply, spent, true);
                final = { coins, spent, price };
                return {
                    ...cur,
                    enabled: true,
                    price: nextPrice,
                    bank: bank + spent,
                    supply: supply + coins,
                    history: this._pushMemecoinHistory(cur.history, nextPrice, spent),
                    updatedAt: Date.now()
                };
            });
            if (!result.committed || !final) {
                return this.showToast('❌ Монета выключена или сделка не прошла', 'error');
            }
            this.userData.money = Math.max(0, (this.userData.money || 0) - final.spent);
            this.userData.memecoin = Math.max(0, Math.floor(this.userData.memecoin || 0)) + final.coins;
            this._recordMemecoinTrade('buy', final.coins, final.price, final.spent);
            this.updateUI();
            this.renderMemecoin();
            await this.saveGame(true);
            this.showToast(`✅ Куплено ${this.formatNumber(final.coins)} DMC по ${this.formatNumber(final.price)} монет`, 'success');
        } catch (error) {
            console.error('Мем-коин: покупка не прошла', error);
            this.showToast('❌ Не удалось купить DMC', 'error');
        } finally {
            this._mcBusy = false;
            this.renderMemecoin();
        }
    }

    async sellMemecoin() {
        if (this._mcBusy) return;
        const m = this.memecoinState || this._normalizeMemecoin(null);
        if (!m.enabled) return this.showToast('❌ Монета сейчас выключена', 'error');
        if (!this._mcDbReady) return this.showToast('❌ Нет связи с базой', 'error');
        const holdings = Math.max(0, Math.floor(this.userData.memecoin || 0));
        const input = document.getElementById('mcSellInput');
        const requested = Math.max(0, Math.floor(Number(input?.value) || 0));
        if (requested <= 0) return this.showToast('❌ Укажи, сколько DMC продать', 'error');
        if (requested > holdings) return this.showToast('❌ У тебя нет столько DMC', 'error');

        this._mcBusy = true;
        this.renderMemecoin();
        let final = null;
        try {
            const result = await this._mcTransaction((cur) => {
                if (!cur || cur.enabled !== true) return;
                const price = Math.max(1, Math.floor(Number(cur.price) || 1));
                const bank = Math.max(0, Math.floor(Number(cur.bank) || 0));
                const supply = Math.max(0, Math.floor(Number(cur.supply) || 0));
                let coins = Math.min(requested, supply);
                if (coins <= 0) return;
                let money = coins * price;
                if (money > bank) {
                    coins = Math.floor(bank / price);
                    if (coins <= 0) return;
                    money = coins * price;
                }
                const nextPrice = this._calcMemecoinPrice(price, bank, supply, money, false);
                final = { coins, money, price };
                return {
                    ...cur,
                    price: nextPrice,
                    bank: bank - money,
                    supply: supply - coins,
                    history: this._pushMemecoinHistory(cur.history, nextPrice, money),
                    updatedAt: Date.now()
                };
            });
            if (!result.committed || !final) {
                return this.showToast('❌ В банке недостаточно монет для продажи', 'error');
            }
            this.userData.memecoin = Math.max(0, holdings - final.coins);
            this.userData.money = Math.max(0, (this.userData.money || 0) + final.money);
            this._recordMemecoinTrade('sell', final.coins, final.price, final.money);
            this.updateUI();
            this.renderMemecoin();
            await this.saveGame(true);
            const partial = final.coins < requested ? ` (в банке хватило только на ${this.formatNumber(final.coins)} DMC)` : '';
            this.showToast(`✅ Продано ${this.formatNumber(final.coins)} DMC, получено ${this.formatNumber(final.money)} монет${partial}`, 'success');
        } catch (error) {
            console.error('Мем-коин: продажа не прошла', error);
            this.showToast('❌ Не удалось продать DMC', 'error');
        } finally {
            this._mcBusy = false;
            this.renderMemecoin();
        }
    }

    _recordMemecoinTrade(type, coins, price, money) {
        if (!Array.isArray(this.userData.memecoinTrades)) this.userData.memecoinTrades = [];
        this.userData.memecoinTrades.unshift({ t: Date.now(), type, coins, price, money });
        if (this.userData.memecoinTrades.length > 40) this.userData.memecoinTrades.length = 40;
    }

    _formatMemecoinDate(ts) {
        const d = new Date(Number(ts) || Date.now());
        try {
            return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            return d.toLocaleString();
        }
    }

    clearMemecoinHistory() {
        if (!this.userData) return;
        this.userData.memecoinTrades = [];
        this.renderMemecoinHistory();
        this.saveGame(true);
        this.showToast('🧾 История сделок очищена', 'success');
    }

    updateHalloweenUI() {
        const usernameEl = document.getElementById('halloweenUsername');
        const dilicksEl = document.getElementById('halloweenDilicks');
        const contributionEl = document.getElementById('userContribution');
        if (usernameEl && this.userData) usernameEl.textContent = this.userData.settings?.displayName || this.userData.username;
        if (dilicksEl && this.userData) dilicksEl.textContent = this.formatNumber(this.userData.dilicks || 0);
        if (contributionEl && this.userData) contributionEl.textContent = this.formatNumber(this.userData.halloweenContribution || 0);
        firebase.database().ref('events/halloween').once('value', (snapshot) => {
            this.renderHalloweenPool(snapshot.val() || {});
        });
    }

    renderHalloweenPool(data) {
        const eventTimer = document.getElementById('eventTimer');
        const totalPoolSpan = document.getElementById('totalPool');
        const poolGoalSpan = document.getElementById('halloweenGoalValue');
        const poolProgressFill = document.getElementById('poolProgress');
        if (data) this.renderHalloweenTopRewards(data.topRewardsPaid || {});
        if (data && data.active === true) {
            if (eventTimer) {
                if (data.endTime) {
                    const remaining = Math.max(0, data.endTime - Date.now());
                    if (remaining <= 0) {
                        eventTimer.textContent = 'Ивент завершён';
                    } else {
                        const days = Math.floor(remaining / 86400000);
                        const hours = Math.floor((remaining % 86400000) / 3600000);
                        const minutes = Math.floor((remaining % 3600000) / 60000);
                        eventTimer.textContent = days > 0 ? `${days}д ${hours}ч ${minutes}м`
                            : hours > 0 ? `${hours}ч ${minutes}м` : `${minutes}м`;
                    }
                } else {
                    eventTimer.textContent = 'Бессрочно';
                }
            }
            const totalPool = Number(data.totalPool) || 0;
            const goal = Number(data.goal) || this.halloweenGoal || 1000000;
            if (totalPoolSpan) totalPoolSpan.textContent = this.formatNumber(totalPool);
            if (poolGoalSpan) poolGoalSpan.textContent = this.formatNumber(goal);
            if (poolProgressFill) poolProgressFill.style.width = Math.min(100, (totalPool / goal) * 100) + '%';
        } else {
            if (eventTimer) eventTimer.textContent = 'Не активен';
            if (totalPoolSpan) totalPoolSpan.textContent = '0';
            if (poolProgressFill) poolProgressFill.style.width = '0%';
        }
    }

    async updateHalloweenTop() {
        const topList = document.getElementById('topList');
        if (!topList) return;
        if (this._halloweenTopBusy) return;      // не запускаем повторно, пока идёт загрузка
        this._halloweenTopBusy = true;
        topList.innerHTML = '<div class="top-item">Загрузка...</div>';
        try {
            // Раньше читалась ВСЯ ветка users целиком — тот же тяжёлый запрос, что
            // и в лидерборде. Теперь: список игроков + чтение по одному с таймаутом.
            let topPlayers = [];
            try {
                const ids = await this._fetchUserIds();
                if (ids.length === 0) throw new Error('нет списка игроков');

                const self = this;
                let cursor = 0;
                async function worker() {
                    while (cursor < ids.length) {
                        const id = ids[cursor++];
                        try {
                            const contribution = Number(await self._restGet('/users/' + id + '/halloweenContribution.json', 6000)) || 0;
                            if (contribution > 0) topPlayers.push({ name: id, contribution, id });
                        } catch (e) { /* пропускаем только этого игрока */ }
                    }
                }
                const workers = [];
                for (let i = 0; i < Math.min(6, ids.length); i++) workers.push(worker());
                await Promise.all(workers);

                // имена нужны только для тех, кто реально в топе
                topPlayers.sort((a, b) => b.contribution - a.contribution);
                topPlayers = topPlayers.slice(0, 10);
                await Promise.all(topPlayers.map(async (p) => {
                    try {
                        const nm = await this._restGet('/users/' + p.id + '/username.json', 6000);
                        if (nm) p.name = nm;
                    } catch (e) { /* оставляем id вместо имени */ }
                }));
            } catch (e) {
                console.warn('Топ ивента: быстрый путь не сработал, пробую полное чтение');
                const snapshot = await this._withTimeout(firebase.database().ref('users').once('value'), 10000);
                const users = snapshot.val() || {};
                topPlayers = [];
                for (const [id, user] of Object.entries(users)) {
                    if (!user || typeof user !== 'object') continue;
                    const contribution = Number(user.halloweenContribution) || 0;
                    if (contribution > 0) topPlayers.push({ name: user.settings?.displayName || user.username || 'Игрок', contribution, id });
                }
                topPlayers.sort((a, b) => b.contribution - a.contribution);
                topPlayers = topPlayers.slice(0, 10);
            }

            topList.innerHTML = '';
            if (topPlayers.length === 0) { topList.innerHTML = '<div class="top-item">Пока нет участников</div>'; return; }
            topPlayers.forEach((player, index) => {
                const item = document.createElement('div');
                item.className = 'top-item';
                let medal = '';
                if (index === 0) medal = '🥇';
                else if (index === 1) medal = '🥈';
                else if (index === 2) medal = '🥉';
                item.innerHTML = `<div class="top-rank">${medal || (index + 1)}</div><div class="top-name">${player.name} ${player.id === localStorage.getItem('userId') ? '👑' : ''}</div><div class="top-value">${this.formatNumber(player.contribution)} 🍬</div>`;
                topList.appendChild(item);
            });
        } catch (error) {
            console.error(error);
            topList.innerHTML = '<div class="top-item">Не удалось загрузить</div>';
        } finally {
            this._halloweenTopBusy = false;
        }
    }

    // Конфеты за клик. Раньше на КАЖДЫЙ КЛИК выполнялись чтение всей ветки ивента
    // из базы + запись + сохранение профиля. Теперь вклад копится локально, а в
    // базу уходит раз в 5 секунд через транзакцию (атомарный инкремент — без гонок).
    addHalloweenContribution(amount) {
        if (!this.halloweenEventActive) return;
        if (amount <= 0) return;
        this.userData.halloweenContribution = (this.userData.halloweenContribution || 0) + amount;
        this._eventAccum = (this._eventAccum || 0) + amount;

        if (this._eventContribEl === undefined) this._eventContribEl = document.getElementById('userContribution');
        if (this._eventContribEl) {
            const text = this.formatNumber(this.userData.halloweenContribution);
            if (this._eventContribEl.textContent !== text) this._eventContribEl.textContent = text;
        }

        if (!this._eventFlushTimer) {
            this._eventFlushTimer = setTimeout(() => {
                this._eventFlushTimer = null;
                this.flushHalloweenContribution();
            }, 5000);
        }
        this.scheduleHalloweenRewardsRender();
        this.saveGame();
    }

    // Перерисовка списка наград не чаще раза в 700 мс: иначе на каждый клик
    // создавалось бы по 5 карточек.
    scheduleHalloweenRewardsRender() {
        if (this._halloweenRewardsTimer) return;
        this._halloweenRewardsTimer = setTimeout(() => {
            this._halloweenRewardsTimer = null;
            this.renderHalloweenRewards();
        }, 700);
    }

    // ===== НАГРАДЫ ХЭЛЛОУИН-ИВЕНТА ЗА КОНФЕТЫ =====
    // Скин «Тыквенный дилик» выдаётся здесь — за 250 собранных конфет.
    renderHalloweenRewards() {
        const list = document.getElementById('halloweenRewardsList');
        if (!list || !this.userData) return;
        const candies = this.userData.halloweenContribution || 0;
        const claimed = this.userData.halloweenClaimed || [];
        list.innerHTML = '';
        this.halloweenRewards.forEach((reward) => {
            const isClaimed = claimed.indexOf(reward.at) !== -1;
            const canClaim = !isClaimed && candies >= reward.at;
            const percent = Math.min(100, (candies / reward.at) * 100);

            const item = document.createElement('div');
            item.className = `hw-reward${isClaimed ? ' claimed' : ''}${canClaim ? ' ready' : ''}`;
            item.innerHTML = `
                <div class="hw-reward-top">
                    <span class="hw-reward-candy">🍬 ${this.formatNumber(reward.at)}</span>
                    <span class="hw-reward-label">${reward.label}</span>
                </div>
                <div class="progress-bar hw-reward-bar"><div class="progress-fill" style="width: ${percent}%"></div></div>
                ${isClaimed
                    ? '<div class="hw-reward-status done">✔ ПОЛУЧЕНО</div>'
                    : canClaim
                        ? '<button class="glass-btn hw-reward-btn liquid-glass">ЗАБРАТЬ</button>'
                        : `<div class="hw-reward-status">${this.formatNumber(candies)} / ${this.formatNumber(reward.at)}</div>`}
            `;
            const btn = item.querySelector('.hw-reward-btn');
            if (btn) btn.addEventListener('click', () => this.claimHalloweenReward(reward.at));
            list.appendChild(item);
        });
    }

    // ===== НАГРАДЫ ЗА ТОП-3 ПО КОНФЕТАМ =====
    // Сами награды выдаёт админ после окончания ивента; здесь показываем
    // условия и статус выдачи (кого уже наградили).
    renderHalloweenTopRewards(paidData) {
        const list = document.getElementById('halloweenTopRewardsList');
        if (!list) return;
        const paid = paidData || {};
        list.innerHTML = '';
        this.halloweenTopRewards.forEach((reward) => {
            const info = paid[String(reward.place)];
            const item = document.createElement('div');
            item.className = 'hw-top-reward' + (info ? ' paid' : '');
            item.innerHTML = `
                <div class="hw-top-reward-place">${reward.medal} ${reward.title}</div>
                <div class="hw-top-reward-value">${this.formatNumber(reward.money)} монет + ${this.formatNumber(reward.dilicks)} диликов</div>
                <div class="hw-top-reward-status">${info ? `✔ Выдано: ${info.name || info.id}` : '⏳ По итогам ивента'}</div>
            `;
            list.appendChild(item);
        });
    }

    async claimHalloweenReward(at) {
        const reward = this.halloweenRewards.find(r => r.at === at);
        if (!reward || !this.userData) return;
        if (!Array.isArray(this.userData.halloweenClaimed)) this.userData.halloweenClaimed = [];
        if (this.userData.halloweenClaimed.indexOf(at) !== -1) return;
        if ((this.userData.halloweenContribution || 0) < at) {
            this.showToast('❌ Ещё не собрано столько конфет', 'error');
            return;
        }

        let message = '';
        if (reward.type === 'money') {
            this.userData.money += reward.value;
            message = `+${this.formatNumber(reward.value)} ${this.getMoneyIcon()}`;
        } else if (reward.type === 'dilicks') {
            this.userData.dilicks += reward.value;
            message = `+${this.formatNumber(reward.value)} ${this.getDilicksIcon()}`;
        } else if (reward.type === 'skin') {
            if (!this.userData.inventory) this.userData.inventory = [];
            if (this.userData.inventory.indexOf(reward.skinId) === -1) {
                this.userData.inventory.push(reward.skinId);
                message = `+скин «${this.skinsData[reward.skinId].name}» ★`;
            } else {
                // Скин уже есть — даём компенсацию, чтобы награда не пропала
                message = 'скин уже был';
            }
            if (reward.extraDilicks) {
                this.userData.dilicks += reward.extraDilicks;
                message += `, +${this.formatNumber(reward.extraDilicks)} ${this.getDilicksIcon()}`;
            }
        }

        this.userData.halloweenClaimed.push(at);
        this.updateUI();
        this.updateInventory();
        this.updateSkinStats();
        this.renderHalloweenRewards();
        await this.saveGame(true);
        this.checkAchievements();
        this.showToast(`🎁 Награда за ${this.formatNumber(at)} конфет: ${message}`, 'success');
    }

    // ===== КОНФЕТНЫЙ БОНУС НА ГЛАВНОЙ (раз в 4 часа) =====
    claimCandyBonus() {
        if (!this.userData) return;
        const now = Date.now();
        const last = this.userData.halloweenBonusAt || 0;
        if (now - last < this.CANDY_BONUS_COOLDOWN) {
            this.showToast('⏱ Бонус ещё не готов', 'warning');
            return;
        }
        this.userData.halloweenBonusAt = now;
        // Конфеты всегда идут в личный зачёт, а в общую копилку — только пока
        // ивент активен (иначе копилка не должна расти).
        this.userData.halloweenContribution = (this.userData.halloweenContribution || 0) + this.CANDY_BONUS_AMOUNT;
        if (this.halloweenEventActive) {
            this._eventAccum = (this._eventAccum || 0) + this.CANDY_BONUS_AMOUNT;
            if (!this._eventFlushTimer) {
                this._eventFlushTimer = setTimeout(() => {
                    this._eventFlushTimer = null;
                    this.flushHalloweenContribution();
                }, 5000);
            }
        }
        const contributionEl = document.getElementById('userContribution');
        if (contributionEl) contributionEl.textContent = this.formatNumber(this.userData.halloweenContribution);
        this.scheduleHalloweenRewardsRender();
        this.saveGame();
        this.updateCandyBonusUI();
        this.createClickEffect(window.innerWidth / 2, window.innerHeight / 2, `🍬 +${this.CANDY_BONUS_AMOUNT}`);
        this.showToast(`🍬 Бонус получен: +${this.CANDY_BONUS_AMOUNT} конфет!`, 'success');
    }

    updateCandyBonusUI() {
        const btn = document.getElementById('candyBonusBtn');
        const timerEl = document.getElementById('candyBonusTimer');
        if (!btn || !timerEl || !this.userData) return;
        const now = Date.now();
        const last = this.userData.halloweenBonusAt || 0;
        const remaining = Math.max(0, this.CANDY_BONUS_COOLDOWN - (now - last));
        if (remaining <= 0) {
            btn.disabled = false;
            btn.classList.remove('disabled');
            timerEl.textContent = 'готово!';
        } else {
            btn.disabled = true;
            btn.classList.add('disabled');
            const h = Math.floor(remaining / 3600000);
            const m = Math.floor((remaining % 3600000) / 60000);
            const s = Math.floor((remaining % 60000) / 1000);
            timerEl.textContent = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
        }
    }

    flushHalloweenContribution() {
        const pending = this._eventAccum || 0;
        if (pending <= 0) return;
        this._eventAccum = 0;
        try {
            firebase.database().ref('events/halloween/totalPool').transaction((current) => {
                return (current || 0) + pending;
            }).catch((error) => {
                console.error('❌ Ошибка обновления копилки ивента:', error);
                this._eventAccum = (this._eventAccum || 0) + pending;
            });
        } catch (error) {
            console.error('❌ Ошибка обновления копилки ивента:', error);
            this._eventAccum = (this._eventAccum || 0) + pending;
        }
    }

    handleClick(e) {
        if (!this.isLoaded && this.userData) this.isLoaded = true;
        const skinMultipliers = this.getSkinMultipliers();
        const skinMultiplier = skinMultipliers[this.userData.currentSkin] || 1;
        let clickPower = this.userData.clickPower * skinMultiplier;
        const rechargeBonus = (this.userData.rechargeBonus || 0) * 0.1;
        clickPower = Math.floor(clickPower * (1 + rechargeBonus));
        // Буст x2 на монеты (если активен)
        const moneyBoost = (this.userData.moneyBoostEnd && Date.now() < this.userData.moneyBoostEnd) ? 2 : 1;
        const dilicksEarned = 1;
        let moneyEarned = clickPower * moneyBoost * this.getPrestigeMultiplier();
        let critMultiplier = 2;
        const masteryBonus = (this.userData.clickerMastery || 0) * 0.1;
        critMultiplier = 2 + masteryBonus;
        const critRoll = Math.random() * 100;
        if (critRoll < this.userData.critChance) {
            moneyEarned *= critMultiplier;
            this.createClickEffect(e.clientX, e.clientY, `КРИТ! x${Math.floor(moneyEarned)}`);
        } else {
            this.createClickEffect(e.clientX, e.clientY, `+${moneyEarned}`);
        }
        this.userData.clicks++;
        this.userData.money += moneyEarned;
        this.userData.dilicks += dilicksEarned;
        this.userData.lastActiveTime = Date.now();
        if (this.halloweenEventActive) {
            this.addHalloweenContribution(1);
            // Хэллоуинский дроп: примерно каждый 10-й клик приносит горсть конфет
            if (Math.random() < 0.10) {
                this.addHalloweenContribution(3);
                this.createClickEffect(e.clientX, e.clientY - 30, '🍬 +3');
            }
        }
        this.addSeasonExp(moneyEarned);
        this.updateUI();
        this.saveGame();
        this.checkAchievements();
        this.updateQuestProgress('clicks');
        this.updateQuestProgress('dilicksEarned', dilicksEarned);
        this.updateQuestProgress('moneyEarned', moneyEarned);
    }

    // Кэш положения контейнера эффектов: getBoundingClientRect() на каждый клик
    // заставлял браузер синхронно пересчитывать layout. Сбрасываем кэш при скролле,
    // повороте экрана и смене вкладки.
    _invalidateRects() {
        this._effectsRect = null;
        this._effectsRectTime = 0;
    }

    _getEffectsRect() {
        const now = Date.now();
        if (this._effectsRect && (now - (this._effectsRectTime || 0)) < 100) return this._effectsRect;
        const rect = this.clickEffects.getBoundingClientRect();
        this._effectsRect = { left: rect.left, top: rect.top };
        this._effectsRectTime = now;
        return this._effectsRect;
    }

    createClickEffect(x, y, text) {
        if (!this.clickEffects) return;
        const effect = document.createElement('div');
        effect.className = 'click-effect';
        effect.textContent = text;
        const rect = this._getEffectsRect();
        effect.style.left = (x - rect.left) + 'px';
        effect.style.top = (y - rect.top) + 'px';
        this.clickEffects.appendChild(effect);
        setTimeout(() => { if (effect.parentNode) effect.remove(); }, 600);
    }

    async buyItem(item, price) {
        if (item === 'wheel_dragon_skin') { this.showToast('❌ Этот скин можно получить только в колесе фортуны!', 'error'); return; }
        if (item.startsWith('uragan_')) { this.showToast('❌ Этот скин можно получить только в ивенте!', 'error'); return; }
        if (item.startsWith('boost_')) {
            // Бусты покупаются в сток, активируются из инвентаря.
            // Лимит: MAX_DAILY_BOOST одного типа в день.
            if (!this.userData.boostStock) this.userData.boostStock = {};
            if (!this.userData.boostDailyCounts || this.userData.boostDailyDate !== new Date().toDateString()) {
                this.userData.boostDailyCounts = {};
                this.userData.boostDailyDate = new Date().toDateString();
            }
            const dailyCount = this.userData.boostDailyCounts[item] || 0;
            if (dailyCount >= this.MAX_DAILY_BOOST) {
                this.showToast(`❌ Лимит: можно купить только ${this.MAX_DAILY_BOOST} шт. одного буста в день!`, 'error');
                return;
            }
            if (this.userData.money < price) { this.showToast(`❌ Недостаточно денег!`, 'error'); return; }
            this.userData.money -= price;
            this.userData.boostStock[item] = (this.userData.boostStock[item] || 0) + 1;
            this.userData.boostDailyCounts[item] = dailyCount + 1;
            this.updateUI();
            await this.saveGame(true);
            this.updateShopStatus();
            this.showToast(`✔ Буст куплен! Осталось сегодня: ${this.MAX_DAILY_BOOST - dailyCount - 1} шт.`, 'success');
            return;
        }
        if (this.userData.inventory && this.userData.inventory.includes(item)) { this.showToast('⚠️ Этот скин уже куплен!', 'warning'); return; }
        if (item === 'dragon_skin') {
            if (this.userData.dilicks >= price) this.userData.dilicks -= price;
            else { this.showToast(`❌ Недостаточно диликов!`, 'error'); return; }
        } else {
            if (this.userData.money >= price) this.userData.money -= price;
            else { this.showToast(`❌ Недостаточно денег!`, 'error'); return; }
        }
        if (!this.userData.inventory) this.userData.inventory = [];
        if (!this.userData.inventory.includes(item)) this.userData.inventory.push(item);
        this.userData.currentSkin = item;
        if (this.clickIcon) this.clickIcon.src = this.skinsData[item].image;
        this.applySkinTheme(item);
        this.updateUI();
        await this.saveGame(true);   // покупка скина фиксируется сразу
        this.updateInventory();
        this.updateShopStatus();
        this.checkAchievements();
        this.showToast(`✔ Куплен скин: ${this.skinsData[item].name}`, 'success');
    }

    renderUpgrades() {
        if (!this.upgradesGrid) return;
        const upgrades = [
            { id: 'clickPower', name: 'Усилитель клика', description: 'Увеличивает силу клика', basePrice: 50, priceMultiplier: 25, getLevel: () => this.userData.clickPower, maxLevel: 100, effect: () => `+${this.userData.clickPower} к клику` },
            { id: 'autoClicker', name: 'Автокликер', description: 'Автоматические клики каждую секунду', basePrice: 100, priceMultiplier: 100, getLevel: () => this.userData.autoClickerLevel, maxLevel: 100, effect: () => `${this.userData.autoClickerLevel} кликов/сек` },
            { id: 'critChance', name: 'Критический удар', description: 'Шанс нанести крит урон', basePrice: 200, priceMultiplier: 50, getLevel: () => this.userData.critChance, maxLevel: 100, effect: () => `${this.userData.critChance}% шанс крита` },
            { id: 'rechargeBonus', name: 'Бонус перезарядки', description: '+10% к силе клика', basePrice: 500, priceMultiplier: 200, getLevel: () => this.userData.rechargeBonus || 0, maxLevel: 50, effect: () => `x${1 + (this.userData.rechargeBonus || 0) * 0.1} к силе` },
            { id: 'clickerMastery', name: 'Мастерство кликера', description: 'Увеличивает крит множитель', basePrice: 1000, priceMultiplier: 300, getLevel: () => this.userData.clickerMastery || 0, maxLevel: 30, effect: () => `x${2 + (this.userData.clickerMastery || 0) * 0.1} крит` },
            { id: 'eventBooster', name: 'Усилитель ивентов', description: '+5% к диликам в ивентах', basePrice: 1500, priceMultiplier: 400, getLevel: () => this.userData.eventBooster || 0, maxLevel: 20, effect: () => `+${(this.userData.eventBooster || 0) * 5}%` }
        ];
        this.upgradesGrid.innerHTML = '';
        for (const upgrade of upgrades) {
            const currentLevel = upgrade.getLevel();
            const price = upgrade.basePrice + (currentLevel * upgrade.priceMultiplier);
            const isMaxLevel = currentLevel >= upgrade.maxLevel;
            const card = document.createElement('div');
            card.className = 'glass-card upgrade-item liquid-glass';
            card.dataset.upgrade = upgrade.id;
            card.innerHTML = `<h3>${upgrade.name}</h3><p class="upgrade-description">${upgrade.description}</p><p>Уровень: <span class="upgrade-level">${currentLevel}</span> / ${upgrade.maxLevel}</p><p>Эффект: <span class="upgrade-effect">${upgrade.effect()}</span></p><p class="upgrade-price">${this.getDilicksIcon()} <span class="price-value">${this.formatNumber(price)}</span></p>${!isMaxLevel ? '<button class="glass-btn upgrade-btn liquid-glass">Улучшить</button>' : '<button class="glass-btn upgrade-btn liquid-glass disabled" disabled>МАКСИМУМ</button>'}`;
            if (!isMaxLevel) {
                const btn = card.querySelector('.upgrade-btn');
                btn.addEventListener('click', () => this.buyUpgrade(upgrade.id, price));
            }
            this.upgradesGrid.appendChild(card);
        }
    }

    async buyUpgrade(upgradeType, price) {
        let success = false;
        switch (upgradeType) {
            case 'clickPower': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.clickPower++; success = true; } break;
            case 'autoClicker': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.autoClickerLevel++; this.restartAutoClicker(); success = true; } break;
            case 'critChance': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.critChance += 5; success = true; } break;
            case 'rechargeBonus': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.rechargeBonus = (this.userData.rechargeBonus || 0) + 1; success = true; } break;
            case 'clickerMastery': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.clickerMastery = (this.userData.clickerMastery || 0) + 1; success = true; } break;
            case 'eventBooster': if (this.userData.dilicks >= price) { this.userData.dilicks -= price; this.userData.eventBooster = (this.userData.eventBooster || 0) + 1; success = true; } break;
        }
        if (!success) { this.showToast(`❌ Недостаточно диликов! Нужно: ${this.formatNumber(price)} ${this.getDilicksIcon()}`, 'error'); return; }
        this.showToast(`✔ Улучшение прокачано!`, 'success');
        this.renderUpgrades();
        this.updateUI();
        await this.saveGame(true);   // списанные дилики фиксируем сразу
        this.checkAchievements();
        this.updateQuestProgress('upgrades');
    }

    updateShopStatus() {
        document.querySelectorAll('.shop-item').forEach(item => {
            const itemId = item.dataset.skin || item.dataset.item;
            const statusEl = document.getElementById(`status-${itemId}`);
            const buyBtn = item.querySelector('.buy-btn');
            // Бусты — не проверяем inventory, показываем лимит X/10
            if (itemId.startsWith('boost_')) {
                this._updateBoostShopStatus(item, itemId, statusEl, buyBtn);
            } else if (this.userData.inventory && this.userData.inventory.includes(itemId)) {
                if (statusEl) statusEl.textContent = 'В инвентаре';
                if (buyBtn) { buyBtn.textContent = 'Куплено'; buyBtn.classList.add('disabled'); buyBtn.disabled = true; }
            } else {
                if (statusEl) statusEl.textContent = 'Не куплено';
                if (buyBtn) { buyBtn.textContent = 'Купить'; buyBtn.classList.remove('disabled'); buyBtn.disabled = false; }
            }
        });
    }

    _updateBoostShopStatus(item, itemId, statusEl, buyBtn) {
        if (!this.userData) {
            if (statusEl) statusEl.textContent = 'Не куплено';
            if (buyBtn) { buyBtn.textContent = 'Купить'; buyBtn.classList.remove('disabled'); buyBtn.disabled = false; }
            return;
        }
        // Сброс дневного лимита если наступил новый день
        if (!this.userData.boostDailyCounts || this.userData.boostDailyDate !== new Date().toDateString()) {
            this.userData.boostDailyCounts = {};
            this.userData.boostDailyDate = new Date().toDateString();
        }
        const dailyCount = this.userData.boostDailyCounts[itemId] || 0;
        const remaining = this.MAX_DAILY_BOOST - dailyCount;
        if (remaining <= 0) {
            if (statusEl) statusEl.textContent = `${dailyCount}/10`;
            if (buyBtn) { buyBtn.textContent = 'Лимит'; buyBtn.classList.add('disabled'); buyBtn.disabled = true; }
        } else {
            if (statusEl) statusEl.textContent = `${remaining}/10`;
            if (buyBtn) { buyBtn.textContent = 'Купить'; buyBtn.classList.remove('disabled'); buyBtn.disabled = false; }
        }
    }

    // ===== БУСТЫ В ИНВЕНТАРЕ =====
    renderBoostInventory() {
        const grid = document.getElementById('boostInventoryGrid');
        if (!grid || !this.userData) return;
        const stock = this.userData.boostStock || {};
        const boostData = {
            boost_money: { name: 'Буст x2 на 1 час', desc: 'Удваивает монеты на 1 час', icon: 'https://avatars.mds.yandex.net/i?id=d2747e92b4fb93d8cee0b3582cb46ea6_l-5332707-images-thumbs&n=13', type: 'money_boost', duration: 3600000 },
            boost_money2: { name: 'Буст x2 на 3 часа', desc: 'Удваивает монеты на 3 часа', icon: 'https://avatars.mds.yandex.net/i?id=d2747e92b4fb93d8cee0b3582cb46ea6_l-5332707-images-thumbs&n=13', type: 'money_boost', duration: 10800000 },
            boost_money3: { name: 'Буст x2 на 12 часов', desc: 'Удваивает монеты на 12 часов', icon: 'https://avatars.mds.yandex.net/i?id=d2747e92b4fb93d8cee0b3582cb46ea6_l-5332707-images-thumbs&n=13', type: 'money_boost', duration: 43200000 },
            boost_click: { name: 'Буст клика +5', desc: 'Вечно +5 к силе клика', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', type: 'click_boost', bonus: 5 },
            boost_click2: { name: 'Буст клика +15', desc: 'Вечно +15 к силе клика', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', type: 'click_boost', bonus: 15 },
            boost_click3: { name: 'Буст клика +50', desc: 'Вечно +50 к силе клика', icon: 'https://cdn-icons-png.flaticon.com/512/4366/4366891.png', type: 'click_boost', bonus: 50 }
        };
        grid.innerHTML = '';
        const keys = Object.keys(stock).filter(k => stock[k] > 0);
        if (keys.length === 0) {
            grid.innerHTML = '<div class="inventory-empty">Бустов пока нет. Купи их в магазине!</div>';
            return;
        }
        keys.forEach((boostId) => {
            const info = boostData[boostId];
            if (!info) return;
            const count = stock[boostId];
            const card = document.createElement('div');
            card.className = 'glass-card inventory-item liquid-glass';
            card.innerHTML = `<div class="skin-preview"><img src="${info.icon}" alt="${info.name}"></div><h3>${info.name}</h3><p class="skin-description">${info.desc}</p><p class="skin-multiplier">📦 В наличии: <strong>${count}</strong> шт.</p><button class="glass-btn equip-btn liquid-glass boost-use-btn">ИСПОЛЬЗОВАТЬ</button>`;
            const btn = card.querySelector('.boost-use-btn');
            if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); this.activateBoost(boostId); });
            grid.appendChild(card);
        });
    }

    async activateBoost(boostId) {
        if (!this.userData.boostStock || !this.userData.boostStock[boostId]) { this.showToast('❌ Буст не найден', 'error'); return; }
        if (this.userData.boostStock[boostId] <= 0) { this.showToast('❌ Бусты закончились', 'error'); return; }
        this.userData.boostStock[boostId]--;
        const boostData = {
            boost_money: { type: 'money_boost', duration: 3600000 },
            boost_money2: { type: 'money_boost', duration: 10800000 },
            boost_money3: { type: 'money_boost', duration: 43200000 },
            boost_click: { type: 'click_boost', bonus: 5 },
            boost_click2: { type: 'click_boost', bonus: 15 },
            boost_click3: { type: 'click_boost', bonus: 50 }
        };
        const info = boostData[boostId];
        if (!info) { this.showToast('❌ Неизвестный буст', 'error'); return; }
        if (info.type === 'money_boost') {
            const now = Date.now();
            const base = Math.max(this.userData.moneyBoostEnd || 0, now);
            this.userData.moneyBoostEnd = base + info.duration;
            const hours = Math.floor(info.duration / 3600000);
            this.showToast(`✔ Буст x2 активирован на ${hours} час(ов)!`, 'success');
        } else if (info.type === 'click_boost') {
            this.userData.clickPower += info.bonus;
            this.showToast(`✔ Сила клика увеличена на +${info.bonus}!`, 'success');
        }
        this.updateUI();
        await this.saveGame(true);
        this.renderBoostInventory();
    }

    updateInventory() {
        if (!this.inventoryGrid) return;
        const inventory = (this.userData.inventory || ['classic']).slice();
        if (!inventory.includes('classic')) inventory.unshift('classic');
        // Фильтр «ЛИМИТКИ»: только скины с флагом limited.
        const visible = this.inventoryFilter === 'limited'
            ? inventory.filter((skinId) => this.skinsData[skinId] && this.skinsData[skinId].limited)
            : inventory;
        // Пропускаем перерисовку, если инвентарь, активный скин и фильтр не менялись
        const invKey = visible.join(',') + '|' + this.userData.currentSkin + '|' + this.inventoryFilter;
        if (this._inventoryKey === invKey) return;
        this._inventoryKey = invKey;
        this.inventoryGrid.innerHTML = '';
        if (visible.length === 0) {
            this.inventoryGrid.innerHTML = '<div class="inventory-empty">Лимитных скинов пока нет. Участвуй в ивентах и колесе фортуны!</div>';
            return;
        }
        visible.forEach((skinId) => {
            const skin = this.skinsData[skinId];
            if (!skin) return;
            const skinCard = document.createElement('div');
            skinCard.className = `glass-card liquid-glass inventory-item ${this.userData.currentSkin === skinId ? 'active' : ''}`;
            skinCard.dataset.skin = skinId;
            const isCurrentSkin = this.userData.currentSkin === skinId;
            let extraClass = '';
            if (skinId === 'uragan_dragon_top3') extraClass = 'skin-uragan-top3';
            if (skinId === 'uragan_holo_top10') extraClass = 'skin-uragan-top10';
            if (skinId === 'uragan_banana_top50') extraClass = 'skin-uragan-top50';
            if (skinId === 'uragan_cursor_top100') extraClass = 'skin-uragan-top100';
            if (skinId === 'wheel_dragon_skin') extraClass = 'skin-wheel-dragon';
            if (skinId === 'wheel_ghost_skin') extraClass = 'skin-ghost';
            if (skinId === 'halloween_pumpkin') extraClass = 'skin-halloween';
            if (extraClass) skinCard.classList.add(extraClass);
            skinCard.innerHTML = `<div class="skin-preview"><img src="${skin.image}" alt="${skin.name}" onerror="this.src='https://cdn-icons-png.flaticon.com/512/4366/4366891.png'"></div><h3>${skin.name}</h3><p class="skin-description">${skin.description}</p>${skin.multiplier > 1 ? `<p class="skin-multiplier">★ x${skin.multiplier} множитель!</p>` : ''}${isCurrentSkin ? '<p class="skin-equipped">✔ ЭКИПИРОВАНО</p>' : '<button class="glass-btn equip-btn liquid-glass">ЭКИПИРОВАТЬ</button>'}`;
            const equipBtn = skinCard.querySelector('.equip-btn');
            if (equipBtn) equipBtn.addEventListener('click', (e) => { e.stopPropagation(); this.equipSkin(skinId); });
            this.inventoryGrid.appendChild(skinCard);
        });
    }

    async equipSkin(skinId) {
        this.userData.currentSkin = skinId;
        if (this.clickIcon) this.clickIcon.src = this.skinsData[skinId].image;
        this.applySkinTheme(skinId);
        const multiplier = this.getSkinMultiplier(skinId);
        if (multiplier > 1 && this.clickPowerSpan && this.userData) this.clickPowerSpan.textContent = this.userData.clickPower * multiplier;
        await this.saveGame(true);   // экипировку фиксируем сразу
        this.updateInventory();
        this.createClickEffect(window.innerWidth / 2, window.innerHeight / 2, `★ ${this.skinsData[skinId].name} ★`);
        if (this.clickIcon) { this.clickIcon.style.transform = 'scale(0.8)'; setTimeout(() => { if (this.clickIcon) this.clickIcon.style.transform = 'scale(1)'; }, 200); }
        this.showToast(`★ Экипирован скин: ${this.skinsData[skinId].name}${multiplier > 1 ? ` (x${multiplier})` : ''}`, 'success');
    }

    // Карта множителей скинов: раньше объект создавался заново на каждый клик и
    // на каждую итерацию автокликера — теперь создаётся один раз.
    getSkinMultipliers() {
        if (!this._skinMultipliers) {
            this._skinMultipliers = { 'uragan_dragon_top3': 145, 'uragan_holo_top10': 100, 'uragan_banana_top50': 55, 'uragan_cursor_top100': 15, 'wheel_dragon_skin': 250, 'wheel_ghost_skin': 35, 'halloween_pumpkin': 5 };
        }
        return this._skinMultipliers;
    }

    startAutoClicker() {
        if (this.autoClickerInterval) clearInterval(this.autoClickerInterval);
        this.autoClickerInterval = setInterval(() => {
            if (this.userData.autoClickerLevel > 0 && this.isLoaded) {
                const skinMultipliers = this.getSkinMultipliers();
                const skinMultiplier = skinMultipliers[this.userData.currentSkin] || 1;
                const rechargeBonus = (this.userData.rechargeBonus || 0) * 0.1;
                const critMultiplier = 2 + (this.userData.clickerMastery || 0) * 0.1;
                const baseClickPower = Math.floor(this.userData.clickPower * skinMultiplier * (1 + rechargeBonus));
                const moneyBoost = (this.userData.moneyBoostEnd && Date.now() < this.userData.moneyBoostEnd) ? 2 : 1;
                const iterations = this.userData.autoClickerLevel;

                let moneyTotal = 0;
                let dilicksTotal = 0;
                let seasonXpTotal = 0;
                let candyDrop = 0;
                for (let i = 0; i < iterations; i++) {
                    let moneyEarned = baseClickPower * moneyBoost;
                    if (Math.random() * 100 < this.userData.critChance) moneyEarned *= critMultiplier;
                    moneyTotal += moneyEarned;
                    dilicksTotal += 1;
                    // Хэллоуинский дроп конфет: те же ~10%, что и на ручном клике
                    if (Math.random() < 0.10) candyDrop += 3;
                    // XP считаем пачкой: раньше на каждую итерацию шло отдельное
                    // обновление сезонной ленты — из-за этого автокликер и лагал.
                    seasonXpTotal += Math.max(1, Math.floor(moneyEarned / 100));
                }

                this.userData.clicks += iterations;
                this.userData.money += moneyTotal;
                this.userData.dilicks += dilicksTotal;
                this.userData.lastActiveTime = Date.now();
                if (this.halloweenEventActive) this.addHalloweenContribution(iterations + candyDrop);
                this.addSeasonExpBatch(seasonXpTotal * 100);

                this.updateUI();
                this.saveGame();
                this.checkAchievements();
                this.updateQuestProgress('clicks', iterations);
                this.updateQuestProgress('dilicksEarned', dilicksTotal);
                this.updateQuestProgress('moneyEarned', moneyTotal);
            }
        }, 1000);
    }

    restartAutoClicker() { this.startAutoClicker(); }

    startPlaytimeTracker() {
        this.playtimeInterval = setInterval(() => {
            if (this.isLoaded) {
                this.userData.playtime++;
                this.updatePlaytimeDisplay();
                this.updateCandyBonusUI();
                this.saveGame();
            }
        }, 1000);
    }

    updatePlaytimeDisplay() {
        if (!this.playtimeSpan) return;
        const hours = Math.floor(this.userData.playtime / 3600);
        const minutes = Math.floor((this.userData.playtime % 3600) / 60);
        const seconds = this.userData.playtime % 60;
        this.playtimeSpan.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }

    async showPlayerProfile(playerId, playerName) {
        const modal = document.getElementById('playerProfileModal');
        if (!modal) return;
        try {
            const userData = await this._restGet('/users/' + playerId + '.json', 10000);
            if (!userData || typeof userData !== 'object') { this.showToast('❌ Игрок не найден', 'error'); return; }
            const username = userData.settings?.displayName || userData.username || playerName || 'Игрок';
            document.getElementById('modalUsername').textContent = username;

            // Длинные суммы (миллиарды) рисуем мельче — иначе не влезают в плашку
            const setStat = (id, text) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.textContent = text;
                el.classList.toggle('is-long', text.length > 11);
                el.classList.toggle('is-xlong', text.length > 14);
            };
            setStat('modalClicks', this.formatNumber(userData.clicks || 0));
            setStat('modalMoney', this.formatNumber(userData.money || 0));
            setStat('modalDilicks', this.formatNumber(userData.dilicks || 0));
            document.getElementById('modalLevel').textContent = userData.seasonLevel || 1;
            const playtime = Math.max(0, Math.floor(Number(userData.playtime) || 0));
            setStat('modalPlaytime',
                Math.floor(playtime / 3600) + 'ч ' + Math.floor((playtime % 3600) / 60) + 'м');

            // Скин игрока: если его нет или картинка не загрузилась — рисуем курсор.
            const avatarImg = document.getElementById('modalAvatar');
            const avatarBox = modal.querySelector('.pp-avatar');
            const skin = userData.currentSkin && this.skinsData ? this.skinsData[userData.currentSkin] : null;
            avatarImg.onerror = () => { if (avatarBox) avatarBox.classList.add('no-skin'); };
            if (skin && skin.image) {
                avatarImg.src = skin.image;
                if (avatarBox) avatarBox.classList.remove('no-skin');
            } else {
                avatarImg.removeAttribute('src');
                if (avatarBox) avatarBox.classList.add('no-skin');
            }

            modal.classList.add('active');
            const closeBtn = document.getElementById('closeProfileModal');
            if (closeBtn) closeBtn.onclick = () => modal.classList.remove('active');
            modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('active'); };
        } catch (error) { console.error(error); this.showToast('❌ Ошибка загрузки профиля', 'error'); }
    }

    // ===== ТАБЛИЦА ЛИДЕРОВ =====
    // Пересобрана: пять метрик (клики, деньги, дилики, время, сезон),
    // подиум топ-3, поиск по игроку, отдельная плашка своей позиции,
    // снимок в localStorage с отметкой времени и ручное обновление.
    async updateLeaderboard(type, force) {
        if (!this.leaderboardBody) return;
        type = type || 'clicks';
        this._leaderboardType = type;

        // Сразу показываем прошлую удачную загрузку (если была) — таблица
        // появляется мгновенно, а свежие данные подставляются по мере чтения.
        const cached = this._lbCacheEntries(type);
        if (cached.length > 0) {
            this._renderLeaderboard(cached.slice(), type, { count: 0, fromCache: true });
            if (force) this._lbSetStatus('Обновление…');
        } else if (!this._leaderboardLoading) {
            this._lbSetStatus('Загрузка…');
            this._renderLeaderboard([], type, { count: 0, loading: true });
        }

        // Загрузка идёт и при старте игры, и при открытии вкладки — не запускаем
        // вторую параллельно, иначе база получает двойную нагрузку и обе тормозят.
        if (this._leaderboardLoading) {
            this._leaderboardPendingType = type;
            return;
        }
        this._leaderboardLoading = true;
        if (this.leaderboardBody) this.leaderboardBody.classList.add('lb-loading');
        try {
            await this._loadLeaderboard(type);
        } finally {
            this._leaderboardLoading = false;
            if (this.leaderboardBody) this.leaderboardBody.classList.remove('lb-loading');
            const pending = this._leaderboardPendingType;
            this._leaderboardPendingType = null;
            // Пока грузились, игрок переключил вкладку — показываем её из снимка
            if (pending && pending !== this._leaderboardType) {
                this._leaderboardType = pending;
                this._renderLeaderboard(this._lbCacheEntries(pending).slice(), pending, { count: 0, fromCache: true });
            }
        }
    }

    async _loadLeaderboard(type) {
        const failed = { count: 0 };
        const cached = this._lbCacheEntries(type);

        // ПУТЬ 1 (основной): вся ветка одним запросом.
        // База отдаёт ветку целиком за ~170 мс против ~540 мс при чтении
        // по одному. Если запрос не пройдёт — уходим на путь 2.
        let reason = '';
        try {
            const users = await this._restGetOnce('/users.json', 8000) || {};
            const entries = [];
            for (const [id, userData] of Object.entries(users)) {
                if (!userData || typeof userData !== 'object') continue;
                if (isHiddenInLeaderboard(id)) continue;   // скрытые не попадают в таблицу
                entries.push(this._makeLeaderboardEntry(id, userData, type));
            }
            if (entries.length === 0) throw new Error('ветка users пуста');
            // Полное чтение — заменяем снимок целиком, чтобы выбывшие игроки не висели
            this._rememberLeaderboardEntries(entries, type, true);
            this._renderLeaderboard(this._lbCacheEntries(type).slice(), type, { count: 0 });
            return;
        } catch (error) {
            reason = (error && error.message) ? error.message : String(error);
            console.warn('Чтение всей ветки не удалось (' + reason + ') — читаю по одному');
        }

        // ПУТЬ 2 (резерв): по одному с повторами.
        // Нужен на случай, если база снова начнёт подвисать на агрегатных запросах.
        try {
            const list = await this._fetchUserIds();
            if (list.length === 0) throw new Error('список игроков пуст (адрес базы: ' + this._dbBaseUrl() + ')');

            const entries = await this._fetchLeaderboardEntries(list, failed);
            if (entries.length === 0) {
                this._lbSetStatus('Не удалось прочитать профили');
                this._renderLeaderboard(cached.slice(), type, { count: failed.count, fromCache: true });
                return;
            }
            this._rememberLeaderboardEntries(entries, type);
            this._renderLeaderboard(this._lbCacheEntries(type).slice(), type, failed);
            return;
        } catch (error) {
            console.error(error);
            const reason2 = (error && error.message) ? error.message : String(error);
            // Если есть прошлая удачная загрузка — показываем её, а не пустой экран
            if (cached.length > 0) {
                this._lbSetStatus('Нет связи · показан прошлый снимок');
                this._renderLeaderboard(cached.slice(), type, { count: 0, fromCache: true });
                console.warn('Показываю сохранённую таблицу: свежую загрузить не удалось (' + (reason || reason2) + ')');
            } else {
                // Показываем настоящую причину: без неё невозможно понять, что чинить
                this._lbSetStatus('Ошибка загрузки');
                this._renderLeaderboard([], type, { count: 0, error: reason || reason2 });
            }
        }
    }

    // Запись таблицы из данных игрока
    _makeLeaderboardEntry(id, userData, type) {
        const settings = userData.settings || {};
        return {
            id: id,
            name: settings.displayName || userData.username || 'Игрок',
            username: userData.username || '',
            value: this._leaderboardValue(userData, type),
            skin: userData.currentSkin || '',
            premium: !!userData.premiumPass,
            level: Number(userData.seasonLevel) || 1,
            prestige: Number(userData.prestigeRank) || 0
        };
    }

    // value из уже загруженной записи игрока
    _leaderboardValue(userData, type) {
        if (!userData) return 0;
        const self = this.userData;
        const isSelf = !!(self && userData.username && userData.username === self.username);
        let raw;
        if (type === 'clicks') raw = isSelf ? self.clicks : userData.clicks;
        else if (type === 'money') raw = isSelf ? self.money : userData.money;
        else if (type === 'dilicks') raw = isSelf ? self.dilicks : userData.dilicks;
        else if (type === 'playtime') raw = isSelf ? self.playtime : userData.playtime;
        else if (type === 'streak') raw = isSelf ? (self.weeklyStreak && self.weeklyStreak.maxStreak) : (userData.weeklyStreak && userData.weeklyStreak.maxStreak);
        else raw = isSelf ? self.seasonLevel : userData.seasonLevel;
        const num = Number(raw);
        return isFinite(num) && num > 0 ? num : 0;
    }

    // Один запрос профиля БЕЗ внутренних повторов (повторы делает вызывающий код).
    // База периодически тормозит на отдельных записях, поэтому «не ответил» —
    // это нормальная ситуация, которую нужно пережить, а не выбросить игрока.
    async _fetchPlayerEntry(id, ms) {
        if (isHiddenInLeaderboard(id)) return null;   // скрытый игрок — не читаем вовсе
        const userData = await this._restGetOnce('/users/' + id + '.json', ms);
        if (!userData || typeof userData !== 'object') return null;
        return this._makeLeaderboardEntry(id, userData, this._leaderboardType);
    }

    // Один проход по списку игроков
    async _fetchEntriesPass(ids, perUserTimeout, concurrency) {
        const entries = [];
        const missed = [];
        const self = this;
        let cursor = 0;

        async function worker() {
            while (cursor < ids.length) {
                const id = ids[cursor++];
                try {
                    const entry = await self._fetchPlayerEntry(id, perUserTimeout);
                    if (entry) entries.push(entry);
                    else missed.push(id);
                } catch (e) {
                    missed.push(id);      // запомним и попробуем ещё раз
                }
            }
        }

        const workers = [];
        for (let i = 0; i < Math.min(concurrency, ids.length); i++) workers.push(worker());
        await Promise.all(workers);
        return { entries, missed };
    }

    // Чтение игроков в несколько проходов.
    // Замеры базы показали: профиль читается за 100-400 мс, но примерно каждый
    // 15-й запрос зависает и не отвечает вообще. Поэтому:
    //  - таймаут КОРОТКИЙ: успешный ответ приходит за 0.2 с, всё что дольше —
    //    это зависание, и ждать его бессмысленно;
    //  - неудачные не выбрасываем, а опрашиваем снова;
    //  - результат показываем после каждого прохода, чтобы список появлялся
    //    сразу, а не через 20 секунд.
    async _fetchLeaderboardEntries(ids, failed) {
        let entries = [];
        let pending = ids.slice();
        const plan = [
            { timeout: 2500, concurrency: 6 },
            { timeout: 2500, concurrency: 4 },
            { timeout: 3000, concurrency: 3 },
            { timeout: 3000, concurrency: 2 }
        ];

        for (let pass = 0; pass < plan.length && pending.length > 0; pass++) {
            const step = plan[pass];
            const result = await this._fetchEntriesPass(pending, step.timeout, step.concurrency);
            entries = entries.concat(result.entries);
            pending = result.missed;

            this._leaderboardFailed = pending.length;

            // Показываем то, что уже есть, чтобы игрок не ждал конца всех проходов
            if (entries.length > 0 && pending.length > 0) {
                this._renderLeaderboard(entries.slice(), this._leaderboardType, { count: pending.length });
            }
            // Между проходами даём базе передохнуть
            if (pending.length > 0 && pass < plan.length - 1) await new Promise(r => setTimeout(r, 300));
        }

        failed.count = pending.length;
        return entries;
    }

    // ===== КЭШ ТАБЛИЦЫ ЛИДЕРОВ =====
    // Версия в ключе: если формат записей изменится, старый кэш не подхватится.
    _loadLeaderboardCache() {
        try {
            const raw = localStorage.getItem('dilicLeaderboardCache_v2');
            if (!raw) return null;
            const data = JSON.parse(raw);
            if (!data || typeof data !== 'object') return null;
            // Записи без имени (старый формат) отбрасываем — они не отрисуются
            for (const key of Object.keys(data)) {
                if (key.charAt(0) === '_') continue;          // служебные поля (_updated)
                if (!Array.isArray(data[key])) { delete data[key]; continue; }
                data[key] = data[key].filter(e => e && e.id && e.name !== undefined && !isHiddenInLeaderboard(e.id));
            }
            return data;
        } catch (e) { return null; }
    }

    _saveLeaderboardCache() {
        try {
            localStorage.setItem('dilicLeaderboardCache_v2', JSON.stringify(this._leaderboardCache || {}));
        } catch (e) { /* localStorage может быть недоступен или переполнен */ }
    }

    // Записи нужной метрики из кэша (пустой массив, если ничего нет).
    // Скрытые игроки (HIDDEN_LEADERBOARD_IDS) отсеиваются здесь — это единая
    // точка чтения для рендера, поэтому они не попадут ни в топ, ни в поиск.
    _lbCacheEntries(type) {
        const list = this._leaderboardCache && this._leaderboardCache[type];
        if (!Array.isArray(list)) return [];
        return list.filter(e => e && !isHiddenInLeaderboard(e.id));
    }

    // Одна запись кэша: свежие данные заменяют старые, но если свежих по игроку
    // нет (не ответил) — остаётся прошлое значение. Так список не «худеет».
    // replace = true — полное чтение, снимок заменяется целиком.
    _rememberLeaderboardEntries(entries, type, replace) {
        this._leaderboardCache = this._leaderboardCache || {};
        // Скрытых игроков не храним в снимке вообще — чтобы их не было
        // ни в таблице, ни в localStorage.
        entries = entries.filter(e => e && !isHiddenInLeaderboard(e.id));
        let result;
        if (replace) {
            result = entries.slice();
        } else {
            const byId = {};
            for (const e of this._lbCacheEntries(type)) byId[e.id] = e;
            for (const e of entries) byId[e.id] = e;      // свежие перекрывают старые
            result = Object.values(byId);
        }
        result.sort((a, b) => b.value - a.value);
        this._leaderboardCache[type] = result;
        this._leaderboardCache['_updated'] = Date.now();
        this._saveLeaderboardCache();
    }

    // Скин игрока для аватара (внешние адреса не грузятся в Telegram — падаем
    // на стандартную картинку).
    _lbAvatarFor(entry) {
        const skin = entry && entry.skin && this.skinsData[entry.skin];
        return (skin && skin.image) || this.skinsData.classic.image;
    }

    _lbSetStatus(text, tone) {
        const el = document.getElementById('lbStatus');
        if (!el) return;
        el.textContent = text || '';
        el.dataset.tone = tone || '';
    }

    _lbFormatTime(ts) {
        try {
            const d = new Date(ts);
            const pad = (n) => String(n).padStart(2, '0');
            return pad(d.getHours()) + ':' + pad(d.getMinutes());
        } catch (e) { return ''; }
    }

    _renderLeaderboard(entries, type, state) {
        state = state || {};
        const body = this.leaderboardBody;
        if (!body) return;

        const myName = localStorage.getItem('currentUser') || (this.userData && this.userData.username) || '';
        const sorted = entries.slice().sort((a, b) => b.value - a.value);
        // Своё место ищем по логину, а не по отображаемому имени
        const myIndex = myName ? sorted.findIndex(e => e.username === myName) : -1;

        // Полный список и состояние запоминаем: поиск и смена метрики
        // перерисовывают строки из него, без повторного запроса к базе.
        this._lbLastSorted = sorted;
        this._lbLastType = type;
        this._lbLastState = state;

        // ---- Подиум: первые три места ----
        const podium = document.getElementById('lbPodium');
        if (podium) {
            podium.innerHTML = '';
            const top3 = sorted.slice(0, 3);
            // Порядок показа: 2-1-3 (серебро слева, золото в центре)
            const order = [1, 0, 2];
            order.forEach((place) => {
                const entry = top3[place];
                if (!entry) return;
                const card = document.createElement('div');
                card.className = 'lb-podium-card lb-place-' + (place + 1) + (entry.username === myName ? ' is-me' : '');
                card.dataset.id = entry.id;
                const medal = place === 0 ? '🥇' : place === 1 ? '🥈' : '🥉';
                const avatar = document.createElement('img');
                avatar.className = 'lb-podium-avatar';
                avatar.loading = 'lazy';
                avatar.alt = '';
                avatar.src = this._lbAvatarFor(entry);
                avatar.onerror = () => { avatar.onerror = null; avatar.src = this.skinsData.classic.image; };
                const crown = document.createElement('div');
                crown.className = 'lb-podium-medal';
                crown.textContent = medal;
                const name = document.createElement('div');
                name.className = 'lb-podium-name';
                name.textContent = entry.name;
                const score = document.createElement('div');
                score.className = 'lb-podium-score';
                score.innerHTML = this._lbScoreHtml(entry.value, type);
                card.append(crown, avatar, name, score);
                card.addEventListener('click', () => this.showPlayerProfile(entry.id, entry.name));
                podium.appendChild(card);
            });
        }

        // ---- Список: с 4-го места ----
        body.innerHTML = '';
        if (state.error) {
            body.innerHTML = '<div class="lb-empty">Не удалось загрузить таблицу<br><span class="lb-empty-sub">' +
                this._lbEscape(state.error) + '</span></div>';
        } else if (state.loading) {
            body.innerHTML = '<div class="lb-empty lb-skeleton"><span></span><span></span><span></span><span></span></div>';
        } else if (sorted.length <= 3) {
            let emptyText = 'Пока никого нет';
            if (sorted.length > 0) {
                emptyText = myIndex >= 0
                    ? 'Ты в топ-3 — остальных игроков пока нет'
                    : 'Список закончился';
            }
            body.innerHTML = '<div class="lb-empty">' + emptyText + '</div>';
        } else {
            const limit = this.LEADERBOARD_LIMIT || 100;
            const items = sorted.slice(3, limit + 3).map((entry, i) => ({ entry: entry, place: i + 4 }));
            this._lbRenderRows(items, type, myName);
        }

        // ---- Своя позиция ----
        // Скрытый из топа игрок (создатель) в списке отсутствует, но своё место
        // он всё равно видит — считаем его по всем остальным игрокам.
        const selfBox = document.getElementById('lbSelf');
        if (selfBox) {
            let me = myIndex >= 0 ? sorted[myIndex] : null;
            let myPlace = myIndex >= 0 ? myIndex + 1 : 0;

            const myId = localStorage.getItem('userId') || '';
            const canShowHidden = !state.error && !state.loading && !me &&
                isHiddenInLeaderboard(myId) && this.userData;
            if (canShowHidden) {
                const settings = this.userData.settings || {};
                me = {
                    id: myId,
                    name: settings.displayName || this.userData.username || 'Игрок',
                    username: this.userData.username || '',
                    value: this._leaderboardValue(this.userData, type)
                };
                // Место = сколько игроков набрали больше + 1
                myPlace = sorted.filter(e => Number(e.value) > Number(me.value)).length + 1;
            }

            if (me) {
                selfBox.hidden = false;
                selfBox.innerHTML = '<span class="lb-self-rank">#' + myPlace + '</span>' +
                    '<span class="lb-self-name">' + this._lbEscape(me.name) + '</span>' +
                    '<span class="lb-self-score">' + this._lbScoreHtml(me.value, type) + '</span>';
            } else {
                selfBox.hidden = true;
                selfBox.innerHTML = '';
            }
        }

        // ---- Статус сверху ----
        if (state.error) {
            this._lbSetStatus('Ошибка загрузки', 'error');
        } else if (state.loading) {
            this._lbSetStatus('Загрузка…');
        } else if (state.fromCache) {
            const ts = this._leaderboardCache && this._leaderboardCache['_updated'];
            this._lbSetStatus('Снимок' + (ts ? ' · ' + this._lbFormatTime(ts) : ''), 'muted');
        } else if (state.count > 0) {
            this._lbSetStatus(sorted.length + ' игроков · не ответили: ' + state.count, 'warn');
        } else {
            this._lbSetStatus(sorted.length + ' игроков · обновлено ' + this._lbFormatTime(Date.now()));
        }

        this._lbApplyFilter();
    }

    // Строки списка: items = [{entry, place}]
    _lbRenderRows(items, type, myName) {
        const body = this.leaderboardBody;
        if (!body) return;
        const fragment = document.createDocumentFragment();
        items.forEach(({ entry, place }) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'lb-row' + (entry.username === myName ? ' is-me' : '');
            row.dataset.id = entry.id;
            row.dataset.name = entry.name;

            const rank = document.createElement('span');
            rank.className = 'lb-rank';
            rank.textContent = place;

            const avatar = document.createElement('img');
            avatar.className = 'lb-avatar';
            avatar.loading = 'lazy';
            avatar.alt = '';
            avatar.src = this._lbAvatarFor(entry);
            avatar.onerror = () => { avatar.onerror = null; avatar.src = this.skinsData.classic.image; };

            const name = document.createElement('span');
            name.className = 'lb-name';
            name.textContent = entry.name;
            if (entry.premium) {
                const crown = document.createElement('span');
                crown.className = 'lb-premium';
                crown.textContent = '👑';
                crown.title = 'Премиум-пропуск';
                name.appendChild(crown);
            }
            if (entry.prestige > 0) {
                const star = document.createElement('span');
                star.className = 'lb-prestige';
                star.textContent = '★' + entry.prestige;
                star.title = 'Ранг престижа: +' + Math.round(entry.prestige * 10) + '% к монетам';
                name.appendChild(star);
            }

            // Аватар и имя — одна ячейка сетки
            const player = document.createElement('span');
            player.className = 'lb-player';
            player.append(avatar, name);

            const score = document.createElement('span');
            score.className = 'lb-score';
            score.innerHTML = this._lbScoreHtml(entry.value, type);

            row.append(rank, player, score);
            row.addEventListener('click', () => this.showPlayerProfile(entry.id, entry.name));
            fragment.appendChild(row);
        });
        body.appendChild(fragment);
    }

    // Значение с иконкой валюты / единицей измерения
    _lbScoreHtml(value, type) {
        if (type === 'money') return this.formatNumber(value) + ' ' + this.getMoneyIcon();
        if (type === 'dilicks') return this.formatNumber(value) + ' ' + this.getDilicksIcon();
        if (type === 'playtime') return this._lbEscape(this.formatLeaderboardValue(value, type));
        if (type === 'season') return '★ ' + this.formatNumber(value);
        if (type === 'streak') return '🔥 ' + this.formatNumber(value);
        return this.formatNumber(value);
    }

    _lbEscape(text) {
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // Поиск по игроку: строки перерисовываются из полного списка,
    // поэтому находятся и те, кто не попал в первые LEADERBOARD_LIMIT мест.
    _lbApplyFilter() {
        const input = document.getElementById('lbSearchInput');
        const query = ((input && input.value) || '').trim().toLowerCase();
        const body = this.leaderboardBody;
        if (!body) return;

        const podium = document.getElementById('lbPodium');
        if (podium) podium.classList.toggle('is-filtered', !!query);

        const sorted = this._lbLastSorted;
        const state = this._lbLastState || {};
        if (!sorted || state.error || state.loading) return;

        const myName = localStorage.getItem('currentUser') || (this.userData && this.userData.username) || '';
        const old = body.querySelector('.lb-no-match');
        if (old) old.remove();

        if (!query) {
            // Нет запроса — обычный вид: топ и первые 100 строк
            body.innerHTML = '';
            if (sorted.length <= 3) {
                body.innerHTML = '<div class="lb-empty">' + (sorted.length ? 'Список закончился' : 'Пока никого нет') + '</div>';
                return;
            }
            const limit = this.LEADERBOARD_LIMIT || 100;
            const items = sorted.slice(3, limit + 3).map((entry, i) => ({ entry: entry, place: i + 4 }));
            this._lbRenderRows(items, this._lbLastType, myName);
            return;
        }

        // С запросом — все совпадения с их настоящими местами
        const items = [];
        sorted.forEach((entry, i) => {
            if (String(entry.name || '').toLowerCase().includes(query)) items.push({ entry: entry, place: i + 1 });
        });

        body.innerHTML = '';
        if (items.length === 0) {
            const note = document.createElement('div');
            note.className = 'lb-empty lb-no-match';
            note.textContent = 'Никого не нашли по запросу «' + query + '»';
            body.appendChild(note);
            return;
        }
        this._lbRenderRows(items, this._lbLastType, myName);
    }

    // Обёртка с таймаутом: промис Firebase отменить нельзя, поэтому просто
    // перестаём его ждать (запрос долетит в фоне и попадёт в кэш).
    _withTimeout(promise, ms) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error('timeout ' + ms + 'ms'));
            }, ms);
            promise.then(
                (value) => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } },
                (error) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } }
            );
        });
    }

    // Адрес базы для прямых REST-запросов.
    // Берём сразу из нескольких источников: firebase.app().options в некоторых
    // сборках пустой, поэтому первым делом смотрим на firebaseConfig из
    // firebase-config.js — он гарантированно содержит databaseURL.
    _dbBaseUrl() {
        const clean = (u) => String(u || '').replace(/\/+$/, '');
        let url = '';
        try {
            if (typeof firebaseConfig !== 'undefined' && firebaseConfig && firebaseConfig.databaseURL) {
                url = firebaseConfig.databaseURL;
            }
        } catch (e) { /* нет доступа — пробуем дальше */ }
        if (!url) {
            try { url = (firebase.app().options && firebase.app().options.databaseURL) || ''; } catch (e) { url = ''; }
        }
        if (!url) url = 'https://dilic-clicker-default-rtdb.europe-west1.firebasedatabase.app';
        return clean(url);
    }

    // Один HTTPS-запрос к базе, без повторов внутри.
    _restGetOnce(path, ms) {
        const base = this._dbBaseUrl();
        if (!base) return Promise.reject(new Error('не удалось определить адрес базы'));
        return this._withTimeout(fetch(base + path, { cache: 'no-store' }), ms).then((res) => {
            if (!res.ok) throw new Error('сервер ответил ' + res.status);
            return res.text();
        }).then((text) => (text ? JSON.parse(text) : null));
    }

    // Чтение с одной повторной попыткой: база периодически подтормаживает.
    async _restGet(path, ms) {
        let lastError = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
            try {
                return await this._restGetOnce(path, ms);
            } catch (e) {
                lastError = e;
                if (attempt === 1) {
                    console.warn('Запрос к базе не удался (' + (e && e.message) + '), повторяю:', path);
                    await new Promise(r => setTimeout(r, 400));
                }
            }
        }
        throw lastError;
    }

    // Список ID всех игроков (REST ?shallow=true) — без скачивания их данных.
    // Именно этот маленький запрос отвечает быстрее всего (130 мс), но и он
    // изредка подвисает, поэтому пробуем несколько раз: без списка таблица
    // не построится вообще.
    async _fetchUserIds(attempts = 3) {
        for (let attempt = 1; attempt <= attempts; attempt++) {
            try {
                const data = await this._restGetOnce('/users.json?shallow=true', 4000);
                if (data && typeof data === 'object') {
                    const ids = Object.keys(data);
                    if (ids.length > 0) return ids;
                    console.warn('Список игроков пуст — в базе нет пользователей?');
                    return [];
                }
            } catch (e) {
                console.warn('Список игроков не получен (попытка ' + attempt + ' из ' + attempts + '):', e && e.message);
                if (attempt < attempts) await new Promise(r => setTimeout(r, 400));
            }
        }
        console.warn('Не удалось получить список игроков | адрес базы:', this._dbBaseUrl());
        return [];
    }

    formatLeaderboardValue(value, type) {
        if (type === 'playtime') { const hours = Math.floor(value / 3600); const minutes = Math.floor((value % 3600) / 60); return `${hours}ч ${minutes}м`; }
        return this.formatNumber(value);
    }

    // Обновление интерфейса с кэшем значений: в DOM пишем только то, что реально
    // изменилось. Раньше на каждый клик выполнялось 4× toLocaleString() и ~8 записей
    // в DOM, даже если числа те же. Метод синхронный — раньше он был async без await,
    // что создавало лишний Promise на каждый клик.
    updateUI() {
        if (!this.userData) return;
        const cache = this._uiCache;

        const displayName = this.userData.settings?.displayName || this.userData.username;
        if (this.usernameDisplay && cache.username !== displayName) {
            this.usernameDisplay.textContent = displayName;
            cache.username = displayName;
        }
        if (this.moneySpan && cache.money !== this.userData.money) {
            this.moneySpan.textContent = this.formatNumber(this.userData.money);
            cache.money = this.userData.money;
            // Обновить кнопку престижа — disabled/текст зависит от монет
            this._updatePrestigeButtonState();
        }
        // Баланс на вкладке мем-коина обновляем без полной перерисовки графика
        const mcMoneyEl = document.getElementById('mcMyMoney');
        if (mcMoneyEl && cache.mcMoney !== this.userData.money) {
            mcMoneyEl.textContent = this.formatNumber(this.userData.money);
            cache.mcMoney = this.userData.money;
        }
        if (this.dilicksSpan && cache.dilicks !== this.userData.dilicks) {
            this.dilicksSpan.textContent = this.formatNumber(this.userData.dilicks);
            cache.dilicks = this.userData.dilicks;
        }
        if (this.clicksSpan && cache.clicks !== this.userData.clicks) {
            this.clicksSpan.textContent = this.formatNumber(this.userData.clicks);
            cache.clicks = this.userData.clicks;
        }
        if (this.clickPowerSpan) {
            const power = this.userData.clickPower * this.getSkinMultiplier(this.userData.currentSkin);
            if (cache.clickPower !== power) {
                this.clickPowerSpan.textContent = power;
                cache.clickPower = power;
            }
        }
        if (this.wheel && this.wheel.balanceSpan && cache.wheelBalance !== this.userData.dilicks) {
            this.wheel.balanceSpan.textContent = this.formatNumber(this.userData.dilicks);
            cache.wheelBalance = this.userData.dilicks;
        }
        this.updatePlaytimeDisplay();
        // Прогресс-бар сезона — через общий батч, без полного обновления вкладки
        this.scheduleSeasonBarSync();
        // Профиль обновляем, только если вкладка действительно открыта
        const profileTab = document.getElementById('profile');
        if (profileTab && profileTab.classList.contains('active')) this.updateProfile();
    }

    // Сохранение в Firebase с коалесценцией: раньше одна полная запись всего профиля
    // уходила в базу НА КАЖДЫЙ КЛИК (при 10 кликах/с — 10 записей/с). Теперь изменения
    // собираются и отправляются не чаще раза в 2 секунды, плюс принудительный сброс
    // при сворачивании Telegram/уходе со страницы, чтобы прогресс не терялся.
    // ===== ЛОКАЛЬНЫЙ КЭШ ПРОФИЛЯ =====
    // Когда база недоступна (нет сети, DNS не резолвится, file://) — игра
    // восстанавливает аккаунт из этой копии, иначе игрок оставался бы без профиля.
    _cacheUser(userId) {
        if (!userId || !this.userData) return;
        try { localStorage.setItem('userCache_' + userId, JSON.stringify(this.userData)); }
        catch (e) { /* переполнение localStorage — тихо игнорируем */ }
    }

    _loadUserCache(userId) {
        try {
            const raw = localStorage.getItem('userCache_' + userId);
            return raw ? JSON.parse(raw) : null;
        } catch (e) { return null; }
    }

    async saveGame(immediate) {
        this._savePending = true;
        if (immediate) { this.flushSaveNow(); return; }
        if (!this._saveTimer) {
            this._saveTimer = setTimeout(() => {
                this._saveTimer = null;
                this._flushSave();
            }, 2000);
        }
        this._bindSaveFlush();
    }

    _bindSaveFlush() {
        if (this._saveBound) return;
        this._saveBound = true;
        const flush = () => this.flushSaveNow();
        window.addEventListener('pagehide', flush);
        window.addEventListener('beforeunload', flush);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flush();
        });
    }

    // Немедленный сброс отложенного сохранения (важные покупки, уход со страницы)
    flushSaveNow() {
        if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
        if (this._saveRetryTimer) { clearTimeout(this._saveRetryTimer); this._saveRetryTimer = null; }
        if (this._savePending) this._flushSave();
    }

    // Если запись не прошла (пропала сеть), повторяем — иначе прогресс остался бы
    // несохранённым до следующего действия игрока.
    _scheduleSaveRetry() {
        if (this._saveRetryTimer || !this.isLoaded) return;
        this._saveRetryTimer = setTimeout(() => {
            this._saveRetryTimer = null;
            if (this._savePending) this._flushSave();
        }, 5000);
    }

    _flushSave() {
        const userId = localStorage.getItem('userId');
        if (!userId || !this.isLoaded || !this.userData) { this._savePending = true; return; }
        this._savePending = false;
        this._cacheUser(userId);   // локальная копия — страховка при недоступности базы
        try {
            firebase.database().ref('users/' + userId).update(this.userData)
                .catch((error) => { console.error('❌ Ошибка сохранения:', error); this._savePending = true; this._scheduleSaveRetry(); });
        } catch (error) {
            console.error('❌ Ошибка сохранения:', error);
            this._savePending = true;
            this._scheduleSaveRetry();
        }
    }

    async logout() {
        if (this.bubbleFrame) cancelAnimationFrame(this.bubbleFrame);
        if (this._bubbleIdleTimer) clearTimeout(this._bubbleIdleTimer);
        if (this.autoClickerInterval) clearInterval(this.autoClickerInterval);
        if (this.playtimeInterval) clearInterval(this.playtimeInterval);
        if (this.questTimerInterval) clearInterval(this.questTimerInterval);
        if (this.banTimerInterval) clearInterval(this.banTimerInterval);
        if (this.maintenanceTimerInterval) clearInterval(this.maintenanceTimerInterval);
        if (this._seasonBarFrame) cancelAnimationFrame(this._seasonBarFrame);
        if (this._eventFlushTimer) { clearTimeout(this._eventFlushTimer); this._eventFlushTimer = null; }
        this.flushHalloweenContribution(); // не теряем конфеты ивента
        this.flushSaveNow();               // и не теряем прогресс
        localStorage.removeItem('currentUser');
        localStorage.removeItem('userId');
        window.location.href = 'register.html';
    }

    createBubble() {
        // Раньше здесь был querySelectorAll('.bubble') на каждое создание пузыря —
        // полный обход DOM. Теперь считаем собственные ссылки.
        if (this._bubbleCount === undefined) this._bubbleCount = 0;
        if (this._bubbleCount > 10) return;
        this._bubbleCount++;
        const bubble = document.createElement('div');
        bubble.className = 'bubble';
        const isMobile = window.innerWidth <= 768;
        const size = isMobile ? Math.random() * 30 + 10 : Math.random() * 50 + 20;
        bubble.style.width = size + 'px';
        bubble.style.height = size + 'px';
        bubble.style.left = Math.random() * 100 + '%';
        bubble.style.bottom = '-50px';
        const duration = isMobile ? 3 + Math.random() * 2 : 4 + Math.random() * 3;
        bubble.style.animationDuration = duration + 's';
        document.body.appendChild(bubble);
        setTimeout(() => {
            if (bubble.parentNode) bubble.remove();
            if (this._bubbleCount > 0) this._bubbleCount--;
        }, duration * 1000);
    }

    startBubbles() {
        // Пузыри создаются в простое: rAF-цикл, который раньше крутился постоянно
        // (60 вызовов в секунду ради одного пузыря раз в 2.5 с), больше не нужен.
        const bubbleInterval = 2500;
        const tick = () => {
            if (!this.isLoaded) { this._bubbleIdleTimer = setTimeout(tick, bubbleInterval); return; }
            if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(() => this.createBubble(), { timeout: 1000 });
            } else {
                this.createBubble();
            }
            this._bubbleIdleTimer = setTimeout(tick, bubbleInterval);
        };
        if (this._bubbleIdleTimer) clearTimeout(this._bubbleIdleTimer);
        this._bubbleIdleTimer = setTimeout(tick, bubbleInterval);
    }

    checkAchievements() {
        if (!this.userData.completedAchievements) this.userData.completedAchievements = [];
        let newAchievementUnlocked = false;
        this.achievementsData.forEach(achievement => {
            const isCompleted = this.userData.completedAchievements.includes(achievement.id);
            const canComplete = achievement.condition(this.userData);
            if (canComplete && !isCompleted) {
                this.userData.completedAchievements.push(achievement.id);
                this.userData.money += achievement.reward.money;
                this.userData.dilicks += achievement.reward.dilicks;
                newAchievementUnlocked = true;
                this.showAchievementNotification(achievement);
            }
        });
        if (newAchievementUnlocked) { this.saveGame(); this.updateUI(); if (document.getElementById('profile')?.classList.contains('active')) this.updateProfile(); }
    }

    updateProfile() {
        if (!this.profileUsername) return;
        const displayName = this.userData.settings?.displayName || this.userData.username;
        this.profileUsername.textContent = displayName;
        this.profileLevel.textContent = this.userData.seasonLevel;
        this.profileClicks.textContent = this.formatNumber(this.userData.clicks);
        this.profileMoney.textContent = this.formatNumber(this.userData.money);
        this.profileDilicks.textContent = this.formatNumber(this.userData.dilicks);
        const hours = Math.floor(this.userData.playtime / 3600);
        const minutes = Math.floor((this.userData.playtime % 3600) / 60);
        this.profilePlaytime.textContent = `${hours}ч ${minutes}м`;
        if (this.profileAvatar && this.userData.currentSkin) this.profileAvatar.src = this.skinsData[this.userData.currentSkin].image;
        this.renderAchievements();
        this.updateSkinStats();
        this.updateStreakBadges();
    }

    renderAchievements() {
        if (!this.achievementsGrid) return;
        this.achievementsGrid.innerHTML = '';
        this.achievementsData.forEach(achievement => {
            const isCompleted = this.userData.completedAchievements?.includes(achievement.id);
            const progress = this.calculateAchievementProgress(achievement);
            const card = document.createElement('div');
            card.className = `achievement-card liquid-glass ${isCompleted ? 'completed' : ''}`;
            card.innerHTML = `<div class="achievement-icon ${!isCompleted ? 'locked' : ''}"><img src="${achievement.icon}" alt="${achievement.name}"></div><h3 class="achievement-title">${achievement.name}</h3><p class="achievement-desc">${achievement.description}</p><div class="achievement-progress"><div class="achievement-progress-bar"><div class="achievement-progress-fill" style="width: ${progress}%"></div></div><div class="achievement-progress-text">${isCompleted ? 'Выполнено' : `${Math.round(progress)}%`}</div></div>`;
            this.achievementsGrid.appendChild(card);
        });
    }

    calculateAchievementProgress(achievement) {
        if (this.userData.completedAchievements?.includes(achievement.id)) return 100;
        switch (achievement.id) {
            case 'firstClick': return Math.min(100, (this.userData.clicks / 1) * 100);
            case 'clicker100': return Math.min(100, (this.userData.clicks / 100) * 100);
            case 'clicker1000': return Math.min(100, (this.userData.clicks / 1000) * 100);
            case 'clicker10000': return Math.min(100, (this.userData.clicks / 10000) * 100);
            case 'clicker100000': return Math.min(100, (this.userData.clicks / 100000) * 100);
            case 'richMan': return Math.min(100, (this.userData.money / 10000) * 100);
            case 'millionaire': return Math.min(100, (this.userData.money / 1000000) * 100);
            case 'dilicMaster': return Math.min(100, (this.userData.dilicks / 5000) * 100);
            case 'dilicLord': return Math.min(100, (this.userData.dilicks / 50000) * 100);
            case 'skinCollector': const totalSkins = Object.keys(this.skinsData).length; const owned = this.userData.inventory?.length || 0; return Math.min(100, (owned / totalSkins) * 100);
            case 'critMaster': return Math.min(100, (this.userData.critChance / 50) * 100);
            case 'critGod': return Math.min(100, (this.userData.critChance / 100) * 100);
            case 'autoClickerMaster': return Math.min(100, (this.userData.autoClickerLevel / 10) * 100);
            case 'autoClickerGod': return Math.min(100, (this.userData.autoClickerLevel / 50) * 100);
            case 'wheelMaster': return this.userData.inventory?.includes('wheel_dragon_skin') ? 100 : 0;
            case 'uraganKing': return this.userData.inventory?.includes('uragan_dragon_top3') ? 100 : 0;
            case 'uraganLord': return this.userData.inventory?.includes('uragan_holo_top10') ? 100 : 0;
            case 'halloweenKing': return this.userData.inventory?.includes('halloween_pumpkin') ? 100 : 0;
            default: return 0;
        }
    }

    showAchievementNotification(achievement) {
        const notification = document.createElement('div');
        notification.className = 'achievement-notification';
        let rewardText = '';
        if (achievement.reward.money > 0) rewardText += `+${achievement.reward.money} ${this.getMoneyIcon()} `;
        if (achievement.reward.dilicks > 0) rewardText += `+${achievement.reward.dilicks} ${this.getDilicksIcon()}`;
        notification.innerHTML = `<div class="notification-icon"><img src="${achievement.icon}" alt="${achievement.name}"></div><div class="notification-content"><h4>Достижение получено!</h4><p>${achievement.name}</p><p class="notification-reward">${rewardText}</p></div>`;
        document.body.appendChild(notification);
        setTimeout(() => notification.classList.add('show'), 100);
        setTimeout(() => { notification.classList.remove('show'); setTimeout(() => notification.remove(), 300); }, 3000);
    }

    updateSkinStats() {
        if (!this.ownedSkinsList) return;
        const totalSkins = Object.keys(this.skinsData).length;
        const ownedSkins = this.userData.inventory?.length || 0;
        if (this.skinProgressFill) this.skinProgressFill.style.width = (ownedSkins / totalSkins) * 100 + '%';
        if (this.ownedSkins) this.ownedSkins.textContent = ownedSkins;
        if (this.totalSkins) this.totalSkins.textContent = totalSkins;
        this.ownedSkinsList.innerHTML = '';
        Object.entries(this.skinsData).forEach(([skinId, skin]) => {
            if (this.userData.inventory?.includes(skinId)) {
                const skinTag = document.createElement('div');
                skinTag.className = `skin-tag liquid-glass ${this.userData.currentSkin === skinId ? 'active' : ''}`;
                if (skinId === 'uragan_dragon_top3') skinTag.classList.add('skin-uragan-top3');
                if (skinId === 'uragan_holo_top10') skinTag.classList.add('skin-uragan-top10');
                if (skinId === 'uragan_banana_top50') skinTag.classList.add('skin-uragan-top50');
                if (skinId === 'uragan_cursor_top100') skinTag.classList.add('skin-uragan-top100');
                if (skinId === 'wheel_dragon_skin') skinTag.classList.add('skin-wheel-dragon');
                if (skinId === 'wheel_ghost_skin') skinTag.classList.add('skin-ghost');
                if (skinId === 'halloween_pumpkin') skinTag.classList.add('skin-halloween');
                skinTag.innerHTML = `<img src="${skin.image}" alt="${skin.name}"><span>${skin.name}</span>`;
                this.ownedSkinsList.appendChild(skinTag);
            }
        });
    }

    activatePromocode() {
        if (!this.promocodeInput) return;
        const code = this.promocodeInput.value.trim().toUpperCase();
        if (!code) { this.showPromocodeMessage('Введите промокод', 'error'); return; }
        const promocode = this.promocodesData[code];
        if (!promocode) { this.showPromocodeMessage('Промокод не найден', 'error'); return; }
        if (promocode.expiryDate && Date.now() > promocode.expiryDate) { this.showPromocodeMessage('Срок истек', 'error'); return; }
        if (this.userData.activatedPromocodes && this.userData.activatedPromocodes.includes(code)) { this.showPromocodeMessage('Уже активировали', 'error'); return; }
        let rewardMessage = '';
        if (promocode.reward.money > 0) { this.userData.money += promocode.reward.money; rewardMessage += `+${this.formatNumber(promocode.reward.money)} ${this.getMoneyIcon()} `; }
        if (promocode.reward.dilicks > 0) { this.userData.dilicks += promocode.reward.dilicks; rewardMessage += `+${this.formatNumber(promocode.reward.dilicks)} ${this.getDilicksIcon()} `; }
        if (promocode.reward.skin) {
            const skinId = promocode.reward.skin;
            if (this.skinsData[skinId] && !this.userData.inventory.includes(skinId)) { this.userData.inventory.push(skinId); rewardMessage += `+скин "${this.skinsData[skinId].name}" ★`; }
            else { this.userData.dilicks += 100; rewardMessage += `+100 ${this.getDilicksIcon()}`; }
        }
        if (!this.userData.activatedPromocodes) this.userData.activatedPromocodes = [];
        this.userData.activatedPromocodes.push(code);
        if (!this.userData.promocodesHistory) this.userData.promocodesHistory = [];
        const now = new Date();
        const dateStr = `${now.getDate().toString().padStart(2, '0')}.${(now.getMonth() + 1).toString().padStart(2, '0')}.${now.getFullYear()}`;
        this.userData.promocodesHistory.push({ code, reward: promocode.reward, date: dateStr, timestamp: Date.now() });
        this.saveGame();
        this.updateUI();
        this.updateInventory();
        this.updatePromocodesList();
        this.updatePromocodesHistory();
        this.showPromocodeMessage(`Промокод активирован! ${rewardMessage}`, 'success');
        this.promocodeInput.value = '';
        this.checkAchievements();
    }

    showPromocodeMessage(text, type) {
        if (!this.promocodeMessage) return;
        this.promocodeMessage.innerHTML = text;
        this.promocodeMessage.className = 'promocode-message ' + type;
        setTimeout(() => { if (this.promocodeMessage) { this.promocodeMessage.innerHTML = ''; this.promocodeMessage.className = 'promocode-message'; } }, 3000);
    }

    updatePromocodesList() {
        if (!this.promocodesList) return;
        this.promocodesList.innerHTML = '';
        Object.values(this.promocodesData).forEach(promocode => {
            const isActivated = this.userData.activatedPromocodes?.includes(promocode.code);
            const isExpired = promocode.expiryDate && Date.now() > promocode.expiryDate;
            if (isActivated || isExpired) return;
            const item = document.createElement('div');
            item.className = 'promocode-item';
            const rewardParts = [];
            if (promocode.reward.money > 0) rewardParts.push(`${this.getMoneyIcon()} +${this.formatNumber(promocode.reward.money)}`);
            if (promocode.reward.dilicks > 0) rewardParts.push(`${this.getDilicksIcon()} +${this.formatNumber(promocode.reward.dilicks)}`);
            if (promocode.reward.skin) rewardParts.push(`★ +скин`);
            item.innerHTML = `<div class="promocode-code">${promocode.code}</div><div class="promocode-reward">${rewardParts.join(' ')}</div>`;
            item.addEventListener('click', () => { if (this.promocodeInput) { this.promocodeInput.value = promocode.code; this.promocodeInput.focus(); } });
            this.promocodesList.appendChild(item);
        });
        if (this.promocodesList.children.length === 0) { const empty = document.createElement('div'); empty.className = 'empty-history'; empty.textContent = 'Нет доступных промокодов'; this.promocodesList.appendChild(empty); }
    }

    updatePromocodesHistory() {
        if (!this.promocodesHistory) return;
        this.promocodesHistory.innerHTML = '';
        const history = this.userData.promocodesHistory || [];
        if (history.length === 0) { const empty = document.createElement('div'); empty.className = 'empty-history'; empty.textContent = 'История пуста'; this.promocodesHistory.appendChild(empty); return; }
        const sortedHistory = [...history].sort((a, b) => b.timestamp - a.timestamp);
        sortedHistory.forEach(item => {
            const historyItem = document.createElement('div');
            historyItem.className = 'history-item';
            const rewardParts = [];
            if (item.reward.money > 0) rewardParts.push(`${this.getMoneyIcon()} +${this.formatNumber(item.reward.money)}`);
            if (item.reward.dilicks > 0) rewardParts.push(`${this.getDilicksIcon()} +${this.formatNumber(item.reward.dilicks)}`);
            if (item.reward.skin) rewardParts.push(`★ +скин`);
            historyItem.innerHTML = `<div class="history-code">${item.code}</div><div class="history-reward">${rewardParts.join(' ')}</div><div class="history-date">${item.date}</div>`;
            this.promocodesHistory.appendChild(historyItem);
        });
    }

    async checkCompensation() {
        if (this.userData.compensationReceived) return;
        const hasOldCollector = this.userData.completedAchievements && this.userData.completedAchievements.includes('skinCollector');
        const currentSkinCount = this.userData.inventory?.length || 0;
        if ((hasOldCollector || currentSkinCount >= 4) && !this.userData.compensationReceived) this.showCompensationDialog();
    }

    showCompensationDialog() {
        if (this.compensationShown) return;
        this.compensationShown = true;
        const modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'compensationModal';
        modal.style.display = 'flex';
        modal.style.opacity = '1';
        modal.style.pointerEvents = 'all';
        modal.innerHTML = `<div class="modal-content liquid-glass" style="max-width:450px;background:rgba(20,25,35,0.95);border:2px solid gold;border-radius:50px;padding:30px;text-align:center;"><h2 style="color:gold;font-size:2rem;margin-bottom:20px;">🎁 БОНУС ОБНОВЛЕНИЯ</h2><div style="margin:20px 0;"><img src="${this.DILICKS_ICON}" style="width:60px;height:60px;border-radius:50%;margin-bottom:15px;"><p style="color:white;font-size:1.2rem;margin-bottom:10px;">В игру добавлены новые скины!</p><div style="background:rgba(255,215,0,0.1);border-radius:30px;padding:15px;margin-bottom:20px;"><span style="color:gold;font-size:2rem;font-weight:bold;">+4500</span><img src="${this.DILICKS_ICON}" style="width:30px;height:30px;border-radius:50%;margin-left:10px;"></div></div><div style="display:flex;gap:15px;justify-content:center;"><button class="modal-btn confirm liquid-glass" id="claimCompensation" style="background:rgba(76,175,80,0.2);border:1px solid #4CAF50;color:white;padding:12px 30px;border-radius:40px;font-weight:bold;cursor:pointer;">ПОЛУЧИТЬ</button><button class="modal-btn cancel liquid-glass" id="closeCompensation" style="background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:white;padding:12px 30px;border-radius:40px;font-weight:bold;cursor:pointer;">ПОЗЖЕ</button></div></div>`;
        document.body.appendChild(modal);
        document.getElementById('claimCompensation').addEventListener('click', () => { this.claimCompensation(); modal.remove(); });
        document.getElementById('closeCompensation').addEventListener('click', () => { modal.remove(); });
    }

    async claimCompensation() {
        this.userData.dilicks += 4500;
        this.userData.compensationReceived = true;
        await this.saveGame(true);   // выдаётся один раз — сохраняем сразу
        this.updateUI();
        this.showToast(`✔ +4500 ${this.getDilicksIcon()} получено!`, 'success');
    }

    checkIfCreator() {
        const userId = localStorage.getItem('userId');
        const adminBtn = document.getElementById('adminLinkBtn');
        if (userId === this.CREATOR_ID && adminBtn) adminBtn.style.display = 'inline-block';
    }
}

// ============================================
// КЛАСС НАСТРОЕК
// ============================================
class Settings {
    constructor(game) { this.game = game; this.init(); }
    init() { this.loadSettings(); this.setupEventListeners(); this.updateUI(); }
    loadSettings() {
        if (!this.game.userData.settings) this.game.userData.settings = { displayName: this.game.userData.username, theme: 'dark', notifications: true, sound: true, animations: true, language: 'ru', performanceMode: false, toastV2: false };
    }
    setupEventListeners() {
        const saveDisplayName = document.getElementById('saveDisplayName');
        if (saveDisplayName) saveDisplayName.addEventListener('click', () => this.saveDisplayName());
        const changePasswordBtn = document.getElementById('changePasswordBtn');
        if (changePasswordBtn) changePasswordBtn.addEventListener('click', () => this.changePassword());
        const themeSelect = document.getElementById('themeSelect');
        if (themeSelect) themeSelect.addEventListener('change', (e) => this.saveTheme(e.target.value));
        const notificationsEnabled = document.getElementById('notificationsEnabled');
        if (notificationsEnabled) notificationsEnabled.addEventListener('change', (e) => { this.game.userData.settings.notifications = e.target.checked; this.game.saveGame(); });
        const soundEnabled = document.getElementById('soundEnabled');
        if (soundEnabled) soundEnabled.addEventListener('change', (e) => { this.game.userData.settings.sound = e.target.checked; this.game.saveGame(); });
        const animationsEnabled = document.getElementById('animationsEnabled');
        if (animationsEnabled) animationsEnabled.addEventListener('change', (e) => { this.game.userData.settings.animations = e.target.checked; this.game.saveGame(); });
        const toastV2Enabled = document.getElementById('toastV2Enabled');
        if (toastV2Enabled) toastV2Enabled.addEventListener('change', (e) => { this.game.userData.settings.toastV2 = e.target.checked; this.game.saveGame(); });
        const languageSelect = document.getElementById('languageSelect');
        if (languageSelect) languageSelect.addEventListener('change', (e) => this.saveLanguage(e.target.value));
        const exportDataBtn = document.getElementById('exportDataBtn');
        if (exportDataBtn) exportDataBtn.addEventListener('click', () => this.exportData());
        const importDataBtn = document.getElementById('importDataBtn');
        if (importDataBtn) importDataBtn.addEventListener('click', () => this.importData());
        const resetProgressBtn = document.getElementById('resetProgressBtn');
        if (resetProgressBtn) resetProgressBtn.addEventListener('click', () => this.confirmResetProgress());
        const deleteAccountBtn = document.getElementById('deleteAccountBtn');
        if (deleteAccountBtn) deleteAccountBtn.addEventListener('click', () => this.confirmDeleteAccount());
        const checkUpdatesBtn = document.getElementById('checkUpdatesBtn');
        if (checkUpdatesBtn) checkUpdatesBtn.addEventListener('click', () => this.checkUpdates());
        // Секрет: «Экспериментальное» открывается тремя кликами по версии.
        const versionText = document.getElementById('appVersionText');
        if (versionText) {
            let taps = 0, tapTimer = null;
            versionText.addEventListener('click', () => {
                taps++;
                clearTimeout(tapTimer);
                tapTimer = setTimeout(() => { taps = 0; }, 1200);
                if (taps >= 3) {
                    taps = 0;
                    clearTimeout(tapTimer);
                    this.unlockExperimental();
                }
            });
        }
    }

    unlockExperimental() {
        const card = document.getElementById('experimentalCard');
        if (!card) return;
        card.style.display = '';
        // Синхронизируем тумблеры (карточка была скрыта при первичной инициализации).
        if (window.syncLiquidToggles) window.syncLiquidToggles();
        this.game.showToast('🧪 Экспериментальное разблокировано', 'success');
    }
    updateUI() {
        const displayNameInput = document.getElementById('displayName');
        if (displayNameInput) displayNameInput.value = this.game.userData.settings.displayName || this.game.userData.username;
        const usernameInput = document.getElementById('username');
        if (usernameInput) usernameInput.value = this.game.userData.username;
        const themeSelect = document.getElementById('themeSelect');
        if (themeSelect) themeSelect.value = this.game.userData.settings.theme || 'dark';
        const notificationsEnabled = document.getElementById('notificationsEnabled');
        if (notificationsEnabled) notificationsEnabled.checked = this.game.userData.settings.notifications !== false;
        const soundEnabled = document.getElementById('soundEnabled');
        if (soundEnabled) soundEnabled.checked = this.game.userData.settings.sound !== false;
        const animationsEnabled = document.getElementById('animationsEnabled');
        if (animationsEnabled) animationsEnabled.checked = this.game.userData.settings.animations !== false;
        const toastV2Enabled = document.getElementById('toastV2Enabled');
        if (toastV2Enabled) toastV2Enabled.checked = this.game.userData.settings.toastV2 === true;
        const languageSelect = document.getElementById('languageSelect');
        if (languageSelect) languageSelect.value = this.game.userData.settings.language || 'ru';
        const perfCheckbox = document.getElementById('performanceMode');
        if (perfCheckbox) perfCheckbox.checked = this.game.userData.settings.performanceMode || false;
        // Настройки применены программно — подтягиваем вид iOS-тумблеров.
        if (window.syncLiquidToggles) window.syncLiquidToggles();
    }

    async saveDisplayName() {
        const input = document.getElementById('displayName');
        const newName = input.value.trim();
        if (!newName) { this.game.showToast('❌ Введите никнейм', 'error'); return; }
        if (newName.length > 20) { this.game.showToast('❌ Максимум 20 символов', 'error'); return; }
        this.game.userData.settings.displayName = newName;
        await this.game.saveGame();
        const profileUsername = document.getElementById('profileUsername');
        if (profileUsername) profileUsername.textContent = newName;
        const usernameDisplay = document.getElementById('usernameDisplay');
        if (usernameDisplay) usernameDisplay.textContent = newName;
        this.game.showToast(`✔ Никнейм изменён на "${newName}"`, 'success');
    }
    async changePassword() {
        const oldPass = document.getElementById('oldPassword').value;
        const newPass = document.getElementById('newPassword').value;
        const confirmPass = document.getElementById('confirmPassword').value;
        if (!oldPass || !newPass || !confirmPass) { this.game.showToast('❌ Заполните все поля', 'error'); return; }
        if (newPass !== confirmPass) { this.game.showToast('❌ Пароли не совпадают', 'error'); return; }
        if (newPass.length < 4) { this.game.showToast('❌ Минимум 4 символа', 'error'); return; }
        if (oldPass !== this.game.userData.password) { this.game.showToast('❌ Неверный пароль', 'error'); return; }
        this.game.userData.password = newPass;
        await this.game.saveGame();
        document.getElementById('oldPassword').value = '';
        document.getElementById('newPassword').value = '';
        document.getElementById('confirmPassword').value = '';
        this.game.showToast('✔ Пароль изменён', 'success');
    }
    saveTheme(theme) {
        this.game.userData.settings.theme = theme;
        this.game.saveGame();
        if (theme === 'light') document.body.style.background = 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)';
        else if (theme === 'dark') document.body.style.background = 'linear-gradient(135deg, #0a0c15 0%, #121520 50%, #0a0c15 100%)';
        else { if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) document.body.style.background = 'linear-gradient(135deg, #0a0c15 0%, #121520 50%, #0a0c15 100%)'; else document.body.style.background = 'linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%)'; }
        this.game.showToast(`✔ Тема изменена`, 'success');
    }
    async saveLanguage(lang) {
        this.game.userData.settings.language = lang;
        await this.game.saveGame();
        this.game.showToast(`✔ Язык изменён`, 'success');
    }
    exportData() {
        try {
            const exportData = { username: this.game.userData.username, displayName: this.game.userData.settings?.displayName || this.game.userData.username, clicks: this.game.userData.clicks, money: this.game.userData.money, dilicks: this.game.userData.dilicks, clickPower: this.game.userData.clickPower, autoClickerLevel: this.game.userData.autoClickerLevel, critChance: this.game.userData.critChance, inventory: this.game.userData.inventory, currentSkin: this.game.userData.currentSkin, seasonLevel: this.game.userData.seasonLevel, seasonExp: this.game.userData.seasonExp, playtime: this.game.userData.playtime, completedAchievements: this.game.userData.completedAchievements, compensationReceived: this.game.userData.compensationReceived, rechargeBonus: this.game.userData.rechargeBonus || 0, clickerMastery: this.game.userData.clickerMastery || 0, eventBooster: this.game.userData.eventBooster || 0, settings: this.game.userData.settings, exportDate: new Date().toLocaleString() };
            const dataStr = JSON.stringify(exportData, null, 2);
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            const date = new Date();
            link.download = `dilic_clicker_${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}.json`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            this.game.showToast('✔ Данные экспортированы', 'success');
        } catch (error) { console.error(error); this.game.showToast('❌ Ошибка экспорта', 'error'); }
    }
    importData() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            if (!confirm('⚠️ Импорт заменит прогресс. Продолжить?')) return;
            try {
                const reader = new FileReader();
                reader.onload = async (event) => {
                    try {
                        const importedData = JSON.parse(event.target.result);
                        if (!this.validateImportedData(importedData)) { this.game.showToast('❌ Неверный формат', 'error'); return; }
                        importedData.username = this.game.userData.username;
                        importedData.password = this.game.userData.password;
                        this.game.userData = importedData;
                        await this.game.saveGame(true);   // импорт нельзя терять при закрытии
                        this.updateUI();
                        this.game.updateUI();
                        this.game.updateInventory();
                        this.game.updateShopStatus();
                        this.game.renderUpgrades();
                        this.game.showToast('✔ Данные импортированы', 'success');
                    } catch (parseError) { this.game.showToast('❌ Ошибка чтения', 'error'); }
                };
                reader.readAsText(file);
            } catch (error) { console.error(error); this.game.showToast('❌ Ошибка импорта', 'error'); }
        };
        input.click();
    }
    validateImportedData(data) {
        const requiredFields = ['clicks', 'money', 'dilicks', 'clickPower', 'inventory', 'currentSkin'];
        for (const field of requiredFields) if (!(field in data)) return false;
        if (typeof data.clicks !== 'number' || typeof data.money !== 'number' || typeof data.dilicks !== 'number') return false;
        if (!Array.isArray(data.inventory)) return false;
        return true;
    }
    confirmResetProgress() { this.showModal('🔄 Сброс прогресса', 'Сбросить весь прогресс?', () => this.resetProgress()); }
    async resetProgress() {
        const username = this.game.userData.username;
        const password = this.game.userData.password;
        const resetData = { clicks: 0, money: 1000, dilicks: 500, clickPower: 1, autoClickerLevel: 0, critChance: 5, inventory: ['classic'], currentSkin: 'classic', seasonLevel: 1, seasonExp: 0, playtime: 0, seasonClaimed: { free: [], premium: [] }, premiumPass: false, completedAchievements: [], activatedPromocodes: [], promocodesHistory: [], compensationReceived: false, rechargeBonus: 0, clickerMastery: 0, eventBooster: 0, eventContribution: 0, halloweenContribution: 0, halloweenClaimed: [], halloweenBonusAt: 0, boostStock: {}, boostDailyCounts: {}, boostDailyDate: '', moneyBoostEnd: 0, settings: this.game.userData.settings, lastSave: Date.now(), username, password };
        this.game.userData = resetData;
        await this.game.saveGame(true);   // сброс прогресса пишем сразу
        this.game.updateUI();
        this.game.updateInventory();
        this.game.updateShopStatus();
        this.game.renderUpgrades();
        this.game.updateSeasonUI();
        this.updateUI();
        this.game.showToast('✔ Прогресс сброшен', 'success');
    }
    confirmDeleteAccount() { this.showModal('🗑️ Удаление аккаунта', 'Удалить аккаунт навсегда?', () => this.deleteAccount()); }
    async deleteAccount() {
        const userId = localStorage.getItem('userId');
        if (userId) await firebase.database().ref('users/' + userId).remove();
        if (this.game.bubbleFrame) cancelAnimationFrame(this.game.bubbleFrame);
        if (this.game.autoClickerInterval) clearInterval(this.game.autoClickerInterval);
        if (this.game.playtimeInterval) clearInterval(this.game.playtimeInterval);
        if (this.game.questTimerInterval) clearInterval(this.game.questTimerInterval);
        localStorage.clear();
        window.location.href = 'register.html';
    }
    checkUpdates() { this.game.showToast('🔄 Установлена последняя версия 0.1.0 BETA', 'info'); }
    showModal(title, message, onConfirm) {
        const oldModal = document.querySelector('.modal-overlay');
        if (oldModal) oldModal.remove();
        const modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.innerHTML = `<div class="modal-content liquid-glass"><h3>${title}</h3><p>${message}</p><div class="modal-buttons"><button class="modal-btn confirm liquid-glass">Да, подтверждаю</button><button class="modal-btn cancel liquid-glass">Отмена</button></div></div>`;
        document.body.appendChild(modal);
        setTimeout(() => modal.classList.add('active'), 10);
        modal.querySelector('.confirm').addEventListener('click', () => { onConfirm(); modal.classList.remove('active'); setTimeout(() => modal.remove(), 300); });
        modal.querySelector('.cancel').addEventListener('click', () => { modal.classList.remove('active'); setTimeout(() => modal.remove(), 300); });
    }
}

// ============================================
// КЛАСС КОЛЕСА ФОРТУНЫ
// ============================================
class WheelOfFortune {
    constructor(game) {
        this.game = game;
        // Хэллоуинская палитра секторов: тыква, ведьмин яд, ночь, кровь, слизь, проклятие.
        // Два скиновых сектора: старый дракон (x250) и новый призрак (x35).
        // hwOnly: true — сектор принадлежит обнове. Пока обнова не включена,
        // такой сектор не рисуется, не участвует в выборе приза и скрыт в
        // описании шансов. Остальные сектора живут всегда.
        this.PRIZES = [
            { name: '2500 МОНЕТ', value: 2500, type: 'money', prob: 50, color: '#5a2d0c' },
            { name: '5500 МОНЕТ', value: 5500, type: 'money', prob: 35, color: '#ff8c1a' },
            { name: '8500 МОНЕТ', value: 8500, type: 'money', prob: 25, color: '#7a2ecc' },
            { name: '11500 МОНЕТ', value: 11500, type: 'money', prob: 15, color: '#8b0000' },
            { name: '5000 ДИЛИКОВ', value: 5000, type: 'dilicks', prob: 5, color: '#4a1a6b' },
            { name: 'ПРИЗРАК x35', value: 'ghost', type: 'skin_ghost', prob: 4.5, color: '#f5f5ff', hwOnly: true },
            { name: 'ОСОБЕННЫЙ СКИН', value: 'skin', type: 'skin', prob: 2.5, color: '#c86bff' }
        ];
        this.SPIN_COST = 2500;
        this.MONEY_ICON = GAME_LOCAL_ICONS.money; this.MONEY_ICON_REMOTE = GAME_REMOTE_ICONS.money;
        // Картинка дилика. Сначала локальный файл рядом с игрой: внешние
        // адреса у части игроков блокируются, и иконка не отображалась.
        this.DILICKS_ICON_REMOTE = GAME_REMOTE_ICONS.dilicks;
        this.DILICKS_ICON = GAME_LOCAL_ICONS.dilicks;

        this.SKIN_ID = 'wheel_dragon_skin';
        this.GHOST_SKIN_ID = 'wheel_ghost_skin';
        // Пропуск анимации — платная функция: 25 000 диликов на 30 дней.
        this.SKIP_COST = 25000;
        this.SKIP_DURATION = 30 * 24 * 60 * 60 * 1000;
        this.rotation = 0;
        this.isSpinning = false;
        this.spinVelocity = 0;
        this.spinDeceleration = 0.985;
        this.spinActive = false;
        this.animationFrame = null;
        // Снапшот набора секторов на время крутки
        this._spinPrizes = null;
        // Включена ли сейчас обнова с хэллоуином
        this.updateOn = document.body.classList.contains('update-hw-on');
        // Кэш текущего набора секторов (индексирован по состоянию обновы)
        this._activePrizes = null;
        this._activePrizesFor = -1;
        // Кэш суммы шансов (индексирован по объекту-набору секторов)
        this._prizeTotal = null;
        this._prizeTotalFor = null;
        // Тема переключена во время крутки — дорисовать после остановки
        this._themeDirty = false;
        this.init();
    }
    init() {
        this.canvas = document.getElementById('wheelCanvas');
        if (this.canvas) this.ctx = this.canvas.getContext('2d');
        this.spinBtn = document.getElementById('wheelSpinBtn');
        this.skipBtn = document.getElementById('wheelSkipBtn');
        this.skipBuyBtn = document.getElementById('wheelSkipBuyBtn');
        this.skipInfo = document.getElementById('wheelSkipInfo');
        this.skipTimer = document.getElementById('wheelSkipTimer');
        this.balanceSpan = document.getElementById('wheelBalance');
        this.resultDisplay = document.getElementById('wheelResultDisplay');
        this.costSpan = document.getElementById('wheelSpinCost');
        this.modal = document.getElementById('skinModal');
        this._skipTickInterval = null;
        this.setupEventListeners();
        // Обнова может включиться/выключиться, когда колесо уже открыто,
        // поэтому следим за её состоянием и перестраиваем колесо на лету.
        window.addEventListener('update-theme-changed', () => this.applyUpdateTheme());
        this.applyUpdateTheme();
        this.updateSkipBtn();
        this.startSkipTicker();
        if (this.ctx) this.drawWheel();
        // При изменении размера окна перерисовываем колесо под новую ширину
        window.addEventListener('resize', () => {
            if (this.isSpinning || !this.ctx) return;
            const card = document.getElementById('wheelCard');
            if (card && card.closest('#wheelContent')?.style.display === 'none') return;
            this.drawWheel();
        }, { passive: true });
        this.updateSpinCost();
        this.updateSpinCost();
    }

    // Включена ли сейчас обнова с хэллоуином. Пока /updateState.activeId пуст,
    // обнова выключена: призрачный сектор не рисуется и не может выпасть.
    isHalloweenOn() {
        return document.body.classList.contains('update-hw-on');
    }

    // Сектора, доступные в текущем состоянии обновы. Массив держим один на
    // состояние: по нему кэшируется сумма шансов и он же замораживается на
    // время крутки.
    getActivePrizes() {
        const on = this.isHalloweenOn();
        if (this._activePrizesFor !== on) {
            this._activePrizes = this.PRIZES.filter((p) => !p.hwOnly || on);
            this._activePrizesFor = on;
        }
        return this._activePrizes;
    }

    // Набор секторов, по которому колесо рисуется и считает результат прямо
    // сейчас. На время крутки список замораживается: обнова может
    // переключиться под летящим указателем, и тогда сектора уехали бы, а
    // выпавший приз перестал бы совпадать с картинкой.
    currentPrizes() {
        if (this.isSpinning && this._spinPrizes) return this._spinPrizes;
        return this.getActivePrizes();
    }

    // Одевает карточку колеса в тему обновы либо в спокойную золотую тему
    // (как экран техработ) и меняет тексты с тыкв/призраков на нейтральные.
    applyUpdateTheme() {
        const on = this.isHalloweenOn();
        const card = document.getElementById('wheelCard');
        if (card) {
            card.classList.toggle('halloween-wheel', on);
            card.classList.toggle('legacy-wheel', !on);
        }
        const scope = card || document;
        scope.querySelectorAll('[data-hw]').forEach((el) => {
            el.textContent = on ? el.getAttribute('data-hw') : el.getAttribute('data-legacy');
        });
        // Призы и сумма шансов пересчитаются сами по new-состоянию.
        // Перерисовываем, только если колесо сейчас не крутится.
        if (this.isSpinning) { this._themeDirty = true; return; }
        if (this.ctx) this.drawWheel();
    }
    // Обновляю надпись с остатком раз в минуту. Тикер нужен только пока
    // колесо открыто, поэтому при уходе со страницы его останавливаем.
    startSkipTicker() {
        if (this._skipTickInterval) clearInterval(this._skipTickInterval);
        this._skipTickInterval = setInterval(() => {
            if (this.skipActive()) this.updateSkipBtn();
        }, 60000);
    }
    stopSkipTicker() {
        if (this._skipTickInterval) { clearInterval(this._skipTickInterval); this._skipTickInterval = null; }
    }

    // Активен ли пропуск анимации (покупка ещё не истекла)
    skipActive() {
        const skipUntil = this.game.userData.wheelSkipUntil;
        if (!skipUntil) return false;
        if (Date.now() >= skipUntil) {
            this.game.userData.wheelSkipUntil = null;
            this.game.saveGame(true);
            return false;
        }
        return true;
    }

    // Сколько осталось до конца пропуска. Формат: «29д 13ч», «13ч 40м» или «40м».
    skipRemainingLabel() {
        const skipUntil = this.game.userData.wheelSkipUntil;
        if (!skipUntil) return '';
        const remaining = Math.max(0, skipUntil - Date.now());
        const days = Math.floor(remaining / (24 * 60 * 60 * 1000));
        const hours = Math.floor((remaining % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
        const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
        if (days > 0) return `${days}д ${hours}ч`;
        if (hours > 0) return `${hours}ч ${minutes}м`;
        return `${minutes}м`;
    }

    // Кнопка СКИП видна только во время крутки. Остаток подписки показываем
    // в info-строке всегда, пока скип активен.
    updateSkipBtn() {
        const active = this.skipActive();
        if (this.skipBtn) this.skipBtn.style.display = (active && this.isSpinning) ? 'inline-block' : 'none';
        if (this.skipBuyBtn) this.skipBuyBtn.style.display = (!active && !this.isSpinning) ? 'inline-block' : 'none';
        if (this.skipInfo) this.skipInfo.style.display = active ? 'flex' : 'none';
        if (this.skipTimer && active) this.skipTimer.textContent = this.skipRemainingLabel();
    }

    buySkip() {
        if (this.skipActive()) return;
        if (this.game.userData.dilicks < this.SKIP_COST) {
            this.game.showToast(`❌ Недостаточно диликов! Нужно: ${this.game.formatNumber(this.SKIP_COST)} ${this.game.getDilicksIcon()}`, 'error');
            return;
        }
        this.game.userData.dilicks -= this.SKIP_COST;
        this.game.userData.wheelSkipUntil = Date.now() + this.SKIP_DURATION;
        this.balanceSpan.textContent = this.game.formatNumber(this.game.userData.dilicks);
        this.game.updateUI();
        this.game.saveGame(true);
        this.updateSkipBtn();
        this.game.showToast(`🔓 СКИП АКТИВИРОВАН НА МЕСЯЦ!`, 'success');
    }

    updateSpinCost() {
        firebase.database().ref('events/wheelEvent').once('value', (snap) => {
            const data = snap.val();
            if (data && data.active && data.spinCost) { this.SPIN_COST = data.spinCost; if (this.costSpan) this.costSpan.textContent = this.SPIN_COST; }
        });
    }
    setupEventListeners() {
        if (this.spinBtn) this.spinBtn.addEventListener('click', () => this.spin());
        if (this.skipBtn) this.skipBtn.addEventListener('click', () => this.skipSpin());
        if (this.skipBuyBtn) this.skipBuyBtn.addEventListener('click', () => this.buySkip());
        // Просмотр скинов-призов: кнопка с data-skin-modal открывает модалку с этим id.
        document.querySelectorAll('[data-skin-modal]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const modal = document.getElementById(btn.getAttribute('data-skin-modal'));
                if (modal) modal.style.display = 'flex';
            });
        });
        document.querySelectorAll('.wheel-modal-close').forEach((btn) => {
            btn.addEventListener('click', () => this._closeSkinModals());
        });
        window.addEventListener('click', (e) => {
            if (e.target && e.target.classList && e.target.classList.contains('wheel-skin-modal')) this._closeSkinModals();
        });
        // Картинка призрака — из skinsData (SVG data URI): внешние файлы в Telegram WebView не грузятся.
        const ghostImg = document.getElementById('ghostSkinPreviewImg');
        const ghostData = this.game.skinsData && this.game.skinsData[this.GHOST_SKIN_ID];
        if (ghostImg && ghostData) ghostImg.src = ghostData.image;
    }
    _closeSkinModals() {
        document.querySelectorAll('.wheel-skin-modal').forEach((m) => { m.style.display = 'none'; });
    }

    // Сумма вероятностей ДОСТУПНЫХ призов. Она НЕ равна 100 (137 с призраком,
    // 132.5 без), поэтому делить на 100 нельзя: сектора занимали 477° вместо
    // 360°, часть колеса рисовалась дважды, и выпадал не тот приз, на который
    // показывает указатель. Делим на сумму — круг заполняется ровно, а
    // отношения между призами сохраняются, то есть шансы не меняются.
    getPrizeTotal() {
        const prizes = this.currentPrizes();
        // Кэш держим привязанным к конкретному набору секторов: при смене
        // обновы или во время крутки массив другой — считаем заново.
        if (this._prizeTotalFor !== prizes) {
            this._prizeTotal = prizes.reduce((sum, p) => sum + (Number(p.prob) || 0), 0) || 100;
            this._prizeTotalFor = prizes;
        }
        return this._prizeTotal;
    }

    // Доля круга, которую занимает приз (0..1)
    getPrizeShare(prize) {
        return (Number(prize.prob) || 0) / this.getPrizeTotal();
    }

    // Рисование колеса: сплошные сектора во весь круг, без колышков и обода.
    drawWheel() {
        // Резкость на больших экранах: рисуем в разрешении реального размера
        // контейнера с учётом devicePixelRatio, а не в фиксированные 450px.
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssSize = this.canvas.clientWidth || 450;
        const size = Math.max(200, Math.round(cssSize * dpr));
        if (this.canvas.width !== size || this.canvas.height !== size) {
            this.canvas.width = size;
            this.canvas.height = size;
        }
        const w = this.canvas.width;
        const h = this.canvas.height;
        const cx = w / 2;
        const cy = h / 2;
        // Колесо почти во весь круг, но с небольшим зазором от края канваса:
        // так видна рамка и свечение секторов, а обводка не срезается.
        // Раньше радиус был 0.4 — вокруг колеса оставалось большое пустое поле.
        const r = Math.min(w, h) / 2 * 0.965;
        this.ctx.clearRect(0, 0, w, h);
        let startAngle = this.rotation - Math.PI / 2;
        const prizes = this.currentPrizes();
        for (let i = 0; i < prizes.length; i++) {
            const prize = prizes[i];
            const sliceAngle = this.getPrizeShare(prize) * 2 * Math.PI;
            const endAngle = startAngle + sliceAngle;
            this.ctx.beginPath();
            this.ctx.moveTo(cx, cy);
            this.ctx.arc(cx, cy, r, startAngle, endAngle);
            this.ctx.closePath();
            this.ctx.fillStyle = prize.color;
            this.ctx.shadowColor = 'rgba(255,255,255,0.3)';
            this.ctx.shadowBlur = 15;
            this.ctx.fill();
            this.ctx.shadowBlur = 0;
            this.ctx.strokeStyle = 'rgba(255,255,255,0.3)';
            this.ctx.lineWidth = 1.5;
            this.ctx.stroke();
            startAngle = endAngle;
        }
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, r * 0.15, 0, 2 * Math.PI);
        this.ctx.fillStyle = 'rgba(255,255,255,0.1)';
        this.ctx.shadowColor = 'rgba(255,140,26,0.6)';
        this.ctx.shadowBlur = 20;
        this.ctx.fill();
        this.ctx.shadowBlur = 0;
        this.ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        this.ctx.lineWidth = 2;
        this.ctx.stroke();
    }


    spin() {

        if (this.isSpinning) return;
        this.updateSpinCost();
        if (this.game.userData.dilicks < this.SPIN_COST) {
            this.resultDisplay.innerHTML = '❌ Недостаточно диликов!';
            this.game.showToast(`❌ Нужно: ${this.SPIN_COST} ${this.game.getDilicksIcon()}`, 'error');
            return;
        }
        this.game.userData.dilicks -= this.SPIN_COST;
        this.balanceSpan.textContent = this.game.formatNumber(this.game.userData.dilicks);
        this.game.updateUI();
        this.game.saveGame();
        // Замораживаем набор секторов до конца анимации: если обнову
        // переключат во время крутки, сектора не уедут из-под указателя.
        this._spinPrizes = this.getActivePrizes();
        this.spinVelocity = 0.45 + Math.random() * 0.3;
        this.spinDeceleration = 0.982 + (Math.random() * 0.01);
        this.spinActive = true;
        this.isSpinning = true;
        this._skipRequested = false;
        this.spinBtn.disabled = true;
        this.updateSkipBtn();
        // Анимация кручения самой карточки
        const wrapper = this.canvas && this.canvas.closest('.wheel-wrapper');
        if (wrapper) wrapper.classList.add('spinning');
        this.resultDisplay.innerHTML = '⏳ КРУТИТСЯ...';
        if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
        this.animationFrame = requestAnimationFrame(() => this.spinAnimation());
        if (navigator.vibrate) navigator.vibrate(30);
    }
    // Пропуск анимации: колесо мгновенно докручивается до результата
    skipSpin() {
        if (!this.isSpinning || this._skipRequested) return;
        this._skipRequested = true;
        this.spinVelocity = 0.35;   // быстрое затухание за ~0.5 сек
        this.spinDeceleration = 0.88;
    }
    spinAnimation() {
        if (!this.spinActive) return;
        this.rotation += this.spinVelocity;
        this.spinVelocity *= this.spinDeceleration;
        this.drawWheel();

        if (this.spinVelocity < 0.002) {
            this.spinActive = false;
            this.spinBtn.disabled = false;
            const wrapper = this.canvas && this.canvas.closest('.wheel-wrapper');
            if (wrapper) wrapper.classList.remove('spinning');
            // isSpinning ещё true, поэтому currentPrizes() отдаёт тот самый
            // снапшот, по которому колесо рисовалось всю крутку. Результат
            // считаем по нему же — иначе приз разъедется с картинкой.
            const prizes = this.currentPrizes();
            // Определяем, на каком секторе остановился указатель.
            // Здесь было ДВЕ ошибки, из-за которых выпадал не тот приз:
            //  1) деление на 100, хотя сумма вероятностей 132.5 — сектора
            //     занимали 477° вместо 360° и часть колеса рисовалась дважды;
            //  2) неверный перевод угла: указатель стоит на 270°, значит
            //     позиция в развёртке секторов = (360° - rotation), а не rotation + 90°.
            // Проверено на 3600 углах: было 2580 расхождений, стало 0.
            const slicePosition = (2 * Math.PI - (this.rotation % (2 * Math.PI))) % (2 * Math.PI);
            let cumulative = 0;
            let selectedPrize = prizes[prizes.length - 1];   // запасной вариант для последнего сектора
            for (let prize of prizes) {
                const slice = this.getPrizeShare(prize) * 2 * Math.PI;
                if (slicePosition >= cumulative && slicePosition < cumulative + slice) { selectedPrize = prize; break; }
                cumulative += slice;
            }
            this.isSpinning = false;
            this._spinPrizes = null;
            // Крутка закончилась — кнопка СКИП прячется, кнопка покупки возвращается
            this.updateSkipBtn();
            // Обнову переключали во время крутки — дорисовываем колесо по
            // новому набору секторов, когда указатель уже остановился.
            if (this._themeDirty) {
                this._themeDirty = false;
                if (this.ctx) this.drawWheel();
            }
            this.givePrize(selectedPrize);
            return;
        }
        this.animationFrame = requestAnimationFrame(() => this.spinAnimation());
    }
    givePrize(prize) {

        let resultHTML = '';
        if (prize.type === 'skin_ghost') {
            if (!this.game.userData.inventory.includes(this.GHOST_SKIN_ID)) {
                this.game.userData.inventory.push(this.GHOST_SKIN_ID);
                resultHTML = '👻 ПРИЗРАК КОЛЕСА 👻';
                this.resultDisplay.style.color = '#f5f5ff';
                this.resultDisplay.style.textShadow = '0 0 30px #f5f5ff';
                this.game.showToast(`👻 Вы получили скин ПРИЗРАК КОЛЕСА x35!`, 'success');
            } else {
                this.game.userData.dilicks += 3000;
                resultHTML = `<span>+3000</span><img src="${this.DILICKS_ICON}" class="wheel-result-icon"><span>(призрак уже был)</span>`;
                this.game.showToast(`+3000 ${this.game.getDilicksIcon()}`, 'success');
            }
        } else if (prize.type === 'skin') {
            if (!this.game.userData.inventory.includes(this.SKIN_ID)) {
                this.game.userData.inventory.push(this.SKIN_ID);
                resultHTML = '★ ОСОБЕННЫЙ СКИН ★';
                this.resultDisplay.style.color = '#ffb7c5';
                this.resultDisplay.style.textShadow = '0 0 30px #ff69b4';
                this.game.showToast(`🎉 Вы получили скин дракона x250!`, 'success');
            } else {
                this.game.userData.dilicks += 10000;
                resultHTML = `<span>+10000</span><img src="${this.DILICKS_ICON}" class="wheel-result-icon"><span>(скин уже был)</span>`;
                this.game.showToast(`+10000 ${this.game.getDilicksIcon()}`, 'success');
            }
        } else if (prize.type === 'money') {
            this.game.userData.money += prize.value;
            resultHTML = `<span>+${this.game.formatNumber(prize.value)}</span><img src="${this.MONEY_ICON}" class="wheel-result-icon">`;
            this.game.showToast(`+${this.game.formatNumber(prize.value)} ${this.game.getMoneyIcon()}`, 'success');
        } else {
            this.game.userData.dilicks += prize.value;
            resultHTML = `<span>+${this.game.formatNumber(prize.value)}</span><img src="${this.DILICKS_ICON}" class="wheel-result-icon">`;
            this.game.showToast(`+${this.game.formatNumber(prize.value)} ${this.game.getDilicksIcon()}`, 'success');
        }
        this.resultDisplay.innerHTML = resultHTML;
        this.balanceSpan.textContent = this.game.formatNumber(this.game.userData.dilicks);
        this.game.updateUI();
        this.game.updateInventory();
        this.game.saveGame();
        this.game.checkAchievements();
        this.game.updateQuestProgress('wheelSpins');
        if (navigator.vibrate) navigator.vibrate(100);
    }
}

// ============================================
// ЗАПУСК + ТЕХРАБОТЫ
// ============================================
document.addEventListener('DOMContentLoaded', () => { window.clickerGame = new ClickerGame(); });

// ===== МИНИ-ПЛАШКА ТЕХРАБОТ ДЛЯ АДМИНА =====
// Админу полноэкранные оверлеи не показываем: он видит компактную плашку
// в углу с типом работ и таймером.
let adminMaintInterval = null;

function isCreatorUser() {
    try {
        return localStorage.getItem('userId') === CREATOR_ID;
    } catch (e) {
        return false;
    }
}

function hideMaintenanceOverlays() {
    const techWorkOverlay = document.getElementById('techWorkOverlay');
    const updateOverlay = document.getElementById('updateOverlay');
    if (techWorkOverlay) techWorkOverlay.style.display = 'none';
    if (updateOverlay) updateOverlay.style.display = 'none';
}

function formatMaintTime(totalSeconds) {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}

function renderAdminMaintenanceBadge(data) {
    const badge = document.getElementById('adminMaintenanceBadge');
    if (!badge) return;

    if (adminMaintInterval) { clearInterval(adminMaintInterval); adminMaintInterval = null; }

    const active = !!(data && data.active === true);
    if (!active) { badge.style.display = 'none'; return; }

    const timerEl = document.getElementById('adminMaintTimer');
    const barEl = document.getElementById('adminMaintBar');
    const iconEl = document.getElementById('adminMaintIcon');
    const titleEl = document.getElementById('adminMaintTitle');
    const noteEl = document.getElementById('adminMaintNote');

    const isUpdate = data.type === 'timer' && !!data.endTime;
    if (iconEl) iconEl.textContent = isUpdate ? '👻' : '🎃';
    // Класс меняет свечение иконки: у обнова оно холодное, как на экране игроков.
    badge.classList.toggle('is-update', isUpdate);
    if (titleEl) titleEl.textContent = isUpdate ? 'До обновы' : 'Технические работы';
    if (noteEl) noteEl.textContent = isUpdate
        ? 'Ведутся технические работы. Скоро обнова появится!'
        : 'Ведутся технические работы. Скоро всё заработает!';


    badge.style.display = 'block';

    if (!data.endTime) {
        if (timerEl) timerEl.style.display = 'none';
        if (barEl) barEl.style.width = '0%';
        return;
    }

    const duration = data.duration || 3600;
    const tick = () => {
        const remaining = Math.max(0, Math.floor((data.endTime - Date.now()) / 1000));
        if (remaining <= 0) {
            badge.style.display = 'none';
            if (adminMaintInterval) { clearInterval(adminMaintInterval); adminMaintInterval = null; }
            return;
        }
        if (timerEl) {
            timerEl.style.display = 'block';
            timerEl.textContent = formatMaintTime(remaining);
        }
        if (barEl) {
            const progress = ((duration - remaining) / duration) * 100;
            barEl.style.width = Math.max(0, Math.min(100, progress)) + '%';
        }
    };

    tick();
    adminMaintInterval = setInterval(tick, 1000);
}

(function initAdminMaintBadgeToggle() {
    const bind = () => {
        const toggle = document.getElementById('adminMaintToggle');
        const badge = document.getElementById('adminMaintenanceBadge');
        if (!toggle || !badge) return;
        toggle.addEventListener('click', () => {
            const collapsed = badge.classList.toggle('collapsed');
            toggle.textContent = collapsed ? '+' : '–';
            toggle.title = collapsed ? 'Развернуть' : 'Свернуть';
        });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
})();

function checkMaintenanceScreen() {
    const maintRef = firebase.database().ref('maintenance');
    maintRef.once('value').then(snapshot => {
        const data = snapshot.val();
        // Админу — только мини-плашка, без полноэкранной блокировки
        if (isCreatorUser()) {
            hideMaintenanceOverlays();
            if (window.timerInterval) clearInterval(window.timerInterval);
            renderAdminMaintenanceBadge(data);
            return;
        }
        const normalOverlay = document.getElementById('techWorkOverlay');

        const updateOverlay = document.getElementById('updateOverlay');
        const timerDiv = document.getElementById('techWorkTimer');
        const updateTimerDiv = document.getElementById('updateTimer');
        const progressBar = document.getElementById('techWorkProgressBar');
        const updateProgressBar = document.getElementById('updateProgressBar');
        if (!normalOverlay || !updateOverlay) return;
        normalOverlay.style.display = 'none';
        updateOverlay.style.display = 'none';
        if (data && data.active === true) {
            if (data.type === 'timer' && data.endTime) {
                updateOverlay.style.display = 'flex';
                const updateTimer = () => {
                    const remaining = data.endTime - Date.now();
                    if (remaining <= 0) { updateOverlay.style.display = 'none'; if (window.timerInterval) clearInterval(window.timerInterval); return; }
                    const seconds = Math.floor(remaining / 1000);
                    const hours = Math.floor(seconds / 3600);
                    const minutes = Math.floor((seconds % 3600) / 60);
                    const secs = seconds % 60;
                    if (updateTimerDiv) { updateTimerDiv.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`; updateTimerDiv.style.display = 'block'; }
                    const total = data.duration || 3600;
                    const progress = ((total - seconds) / total) * 100;
                    if (updateProgressBar) updateProgressBar.style.width = Math.max(0, Math.min(100, progress)) + '%';
                };
                updateTimer();
                if (window.timerInterval) clearInterval(window.timerInterval);
                window.timerInterval = setInterval(updateTimer, 1000);
            } else {
                normalOverlay.style.display = 'flex';
                if (data.endTime) {
                    if (timerDiv) timerDiv.style.display = 'block';
                    if (progressBar) progressBar.style.width = '100%';
                    const endTime = data.endTime;
                    const updateNormalTimer = () => {
                        const remaining = Math.max(0, Math.floor((endTime - Date.now()) / 1000));
                        if (remaining <= 0) { normalOverlay.style.display = 'none'; if (window.timerInterval) clearInterval(window.timerInterval); return; }
                        const hours = Math.floor(remaining / 3600);
                        const minutes = Math.floor((remaining % 3600) / 60);
                        const seconds = remaining % 60;
                        if (timerDiv) timerDiv.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
                        const total = data.duration || 3600;
                        const progress = ((total - remaining) / total) * 100;
                        if (progressBar) progressBar.style.width = progress + '%';
                    };
                    updateNormalTimer();
                    if (window.timerInterval) clearInterval(window.timerInterval);
                    window.timerInterval = setInterval(updateNormalTimer, 1000);
                } else { if (timerDiv) timerDiv.style.display = 'none'; if (progressBar) progressBar.style.width = '0%'; }
            }
        } else { if (window.timerInterval) clearInterval(window.timerInterval); }
    }).catch(err => console.error('Ошибка проверки техработ:', err));
}

function listenMaintenanceChanges() {
    const maintRef = firebase.database().ref('maintenance');
    maintRef.on('value', () => { checkMaintenanceScreen(); });
}

setTimeout(() => { checkMaintenanceScreen(); listenMaintenanceChanges(); }, 1000);

let activeTechInterval = null;
let activeUpdateInterval = null;

function checkAllScreens() {
    const maintRef = firebase.database().ref('maintenance');
    maintRef.once('value').then((snapshot) => {
        const data = snapshot.val();
        const techWorkOverlay = document.getElementById('techWorkOverlay');
        const updateOverlay = document.getElementById('updateOverlay');
        if (!techWorkOverlay || !updateOverlay) return;
        techWorkOverlay.style.display = 'none';
        updateOverlay.style.display = 'none';
        if (activeTechInterval) clearInterval(activeTechInterval);
        if (activeUpdateInterval) clearInterval(activeUpdateInterval);
        // Админу вместо блокирующих экранов — мини-плашка
        if (isCreatorUser()) {
            renderAdminMaintenanceBadge(data);
            return;
        }
        if (!data || data.active !== true) return;

        if (data.type !== 'timer' || !data.endTime) {
            techWorkOverlay.style.display = 'flex';
            const timerDiv = document.getElementById('techWorkTimer');
            const progressBar = document.getElementById('techWorkProgressBar');
            if (timerDiv) timerDiv.style.display = 'none';
            if (progressBar) progressBar.style.width = '0%';
            return;
        }
        if (data.type === 'timer' && data.endTime) {
            updateOverlay.style.display = 'flex';
            const updateTimerDiv = document.getElementById('updateTimer');
            const updateProgressBar = document.getElementById('updateProgressBar');
            if (!updateTimerDiv || !updateProgressBar) return;
            const updateTimerDisplay = () => {
                const remaining = data.endTime - Date.now();
                if (remaining <= 0) { updateOverlay.style.display = 'none'; if (activeUpdateInterval) clearInterval(activeUpdateInterval); return; }
                const totalSeconds = Math.floor(remaining / 1000);
                const hours = Math.floor(totalSeconds / 3600);
                const minutes = Math.floor((totalSeconds % 3600) / 60);
                const seconds = totalSeconds % 60;
                updateTimerDiv.textContent = `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
                updateTimerDiv.style.display = 'block';
                const totalDuration = data.duration || 3600;
                const progress = ((totalDuration - totalSeconds) / totalDuration) * 100;
                updateProgressBar.style.width = Math.max(0, Math.min(100, progress)) + '%';
            };
            updateTimerDisplay();
            activeUpdateInterval = setInterval(updateTimerDisplay, 1000);
        }
    }).catch(err => console.error('Ошибка проверки экранов:', err));
}

function listenScreenChanges() {
    const maintRef = firebase.database().ref('maintenance');
    maintRef.on('value', () => { checkAllScreens(); });
}

function initScreens() { checkAllScreens(); listenScreenChanges(); }

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initScreens);
else initScreens();

(function fixPerformanceMode() {
    const perfCheckbox = document.getElementById('performanceMode');
    if (!perfCheckbox) return;
    function updateNavButtonsDisplay() {
        const isPerformanceMode = document.body.classList.contains('no-liquid-animations');
        const isMobile = window.innerWidth <= 768;
        document.querySelectorAll('.nav-btn').forEach(btn => {
            const textSpan = btn.querySelector('.nav-text');
            if (!textSpan) return;
            if (isPerformanceMode && isMobile) textSpan.style.display = 'none';
            else textSpan.style.display = '';
        });
    }
    const observer = new MutationObserver(() => updateNavButtonsDisplay());
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', updateNavButtonsDisplay);
    updateNavButtonsDisplay();
})();

/* ============================================================
   UPDATE REVEAL — витрина обновы.
   Пока /updateState.activeId пуст, в игре нет НИЧЕГО из обновы:
   ни декора вкладок, ни баннеров, ни конфетного бонуса,
   ни хэллоуинского колеса, ни плашек ивента.

   scheduledId = обнова «привязана к концу таймера» (СИНХРО).
   Когда activeId появляется впервые И он был запланирован —
   играем катсцену появления. Если обнова включена кнопкой без
   таймера — контент просто появляется сразу, без анимаций.
   ============================================================ */
const UPDATE_HW_SELECTOR = [
    '.hw-decor', '.halloween-banner', '#halloweenBanner', '#candyBonusBtn',
    '.hw-wheel-decor', '#halloweenEventCard', '.halloween-progress-card',
    '#halloweenTopSection', '.hw-event-tile'
].join(', ');

const UpdateReveal = {
    state: null,
    wasScheduled: false,
    appliedId: null,
    playing: false,

    init() {
        try {
            firebase.database().ref('updateState').on('value', snap => this.onChange(snap.val()));
        } catch (e) {
            console.warn('updateState недоступен — оставляю игру без обновы', e);
            this.apply('none', false);
        }
    },

    onChange(v) {
        this.state = v || {};
        const activeId = this.state.activeId || null;
        const scheduledId = this.state.scheduledId || null;
        if (scheduledId) this.wasScheduled = true;

        if (!activeId) { this.wasScheduled = false; this.apply('none', false); return; }

        const isNew = activeId !== this.appliedId;
        // катсцена — только когда обнова появилась впервые и была запланирована через СИНХРО
        const cinematic = isNew && this.wasScheduled;
        this.apply(activeId, cinematic);
        if (isNew) this.wasScheduled = false;
    },

    apply(id, cinematic) {
        const on = id && id !== 'none';
        this.appliedId = on ? id : null;
        const halloween = !!on && id === 'halloween-2026';
        document.body.classList.toggle('update-hw-on', halloween);
        document.body.classList.toggle('update-on', !!on);
        // Сообщаем всем, кто зависит от витрины обновы (например, колесу
        // фортуны: без обновы там нет призрачного сектора и тыквенного декора).
        try {
            window.dispatchEvent(new CustomEvent('update-theme-changed', { detail: { halloween: halloween } }));
        } catch (e) { /* старые WebView без CustomEvent — просто пропускаем */ }
        if (on && cinematic && !this.playing) this.playCinematic();
    },

    playCinematic() {
        this.playing = true;
        const stage = document.createElement('div');
        stage.className = 'upd-cine';
        stage.innerHTML = '<div class="upd-cine-flash"></div>' +
            '<div class="upd-cine-card"><div class="upd-cine-emoji">🎃</div>' +
            '<div class="upd-cine-title">Диликовый Хэллоуин 2026</div>' +
            '<div class="upd-cine-sub">обнова уже в игре</div></div>';
        document.body.appendChild(stage);
        document.body.classList.add('upd-cine-live');

        // волной по вкладкам: декор и баннеры вспыхивают слева направо
        const tabs = Array.prototype.slice.call(document.querySelectorAll('.content > .tab'));
        tabs.forEach((tab, i) => { setTimeout(() => tab.classList.add('upd-swept'), i * 260); });

        const total = 900 + tabs.length * 260;
        setTimeout(() => {
            stage.classList.add('upd-cine-out');
            document.body.classList.remove('upd-cine-live');
            setTimeout(() => { stage.remove(); this.playing = false; tabs.forEach(tb => tb.classList.remove('upd-swept')); }, 700);
        }, total);
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => UpdateReveal.init());
else UpdateReveal.init