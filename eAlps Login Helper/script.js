(() => {
    'use strict';

    const LOG_PREFIX = '[eALPS Login Helper]';
    const STORAGE_KEY = 'matrixChars';
    const SEQUENCE_LENGTH = 4;
    const ASCII_ALPHA_PATTERN = /^[A-Z]$/;

    const IMAGE_BUTTON_SELECTOR = 'div.input_imgdiv_class';
    const LOGIN_BUTTON_ID = 'btnLogin';

    const WAIT_TIMEOUT_MS = 5000;
    const WAIT_INTERVAL_MS = 100;
    const STABILIZE_DELAY_MS = 300;
    const LOGIN_CLICK_DELAY_MS = 500;

    // 同一設定での連続再実行を抑止するクールダウン設定
    const ATTEMPT_GUARD_KEY = 'ealps_login_helper_last_attempt';
    const ATTEMPT_COOLDOWN_MS = 10000;

    /**
     * 認証文字配列が有効な4文字（A-Z）か検証する。
     * @param {unknown} value
     * @returns {value is string[]}
     */
    function isValidSequence(value) {
        return (
            Array.isArray(value) &&
            value.length === SEQUENCE_LENGTH &&
            value.every((ch) => typeof ch === 'string' && ASCII_ALPHA_PATTERN.test(ch))
        );
    }

    /**
     * 認証文字（A-Z）を対応する画像ファイル名（i1.gif〜i26.gif）へ変換する。
     * @param {string} char
     * @returns {string | null}
     */
    function convertCharToFilename(char) {
        if (typeof char !== 'string' || !ASCII_ALPHA_PATTERN.test(char)) {
            return null;
        }
        const num = char.charCodeAt(0) - 64;
        return `i${num}.gif`;
    }

    /**
     * 4文字配列から非可逆な短い識別ハッシュ（FNV-1a 32bit）を生成する。
     * sessionStorage に平文の認証文字を残さないために使用する。
     * @param {string[]} chars
     * @returns {string}
     */
    function computeSequenceSignature(chars) {
        const input = chars.join('');
        let hash = 0x811c9dc5;
        for (let i = 0; i < input.length; i++) {
            hash ^= input.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0).toString(16);
    }

    /**
     * 直前に同一設定で試行したばかりかどうかを判定する。
     * 認証失敗による無限リロード・ログインループを防止する。
     * @param {string} signature
     * @returns {boolean}
     */
    function isInCooldown(signature) {
        try {
            const raw = sessionStorage.getItem(ATTEMPT_GUARD_KEY);
            if (!raw) {
                return false;
            }
            const parsed = JSON.parse(raw);
            if (
                parsed &&
                typeof parsed.sig === 'string' &&
                typeof parsed.at === 'number' &&
                parsed.sig === signature &&
                Date.now() - parsed.at < ATTEMPT_COOLDOWN_MS
            ) {
                return true;
            }
        } catch {
            // sessionStorage が無効または破損している場合はガードをスキップする
        }
        return false;
    }

    /**
     * 今回の自動ログイン試行時刻とハッシュを記録する。
     * @param {string} signature
     */
    function recordAttempt(signature) {
        try {
            sessionStorage.setItem(
                ATTEMPT_GUARD_KEY,
                JSON.stringify({ sig: signature, at: Date.now() })
            );
        } catch {
            // sessionStorage への書き込み不可環境では無視する
        }
    }

    /**
     * CSS の backgroundImage 値からファイル名部分（小文字）を厳密に抽出する。
     * @param {string} bgImage
     * @returns {string | null}
     */
    function extractImageFilename(bgImage) {
        if (typeof bgImage !== 'string' || bgImage.trim() === '' || bgImage === 'none') {
            return null;
        }
        const urlMatch = bgImage.match(/url\(\s*(['"]?)(.*?)\1\s*\)/i);
        const rawUrl = urlMatch ? urlMatch[2] : bgImage;
        // クエリ文字列・フラグメントを除いた末尾のファイル名を取り出す
        const cleaned = rawUrl.split(/[?#]/)[0];
        const parts = cleaned.split('/');
        const filename = parts[parts.length - 1];
        return filename ? filename.trim().toLowerCase() : null;
    }

    /**
     * 画像ボタンの backgroundImage 値を取得する（インライン未指定時は計算済みスタイルを参照）。
     * @param {Element} button
     * @returns {string}
     */
    function getButtonBackgroundImage(button) {
        if (button.style && button.style.backgroundImage) {
            return button.style.backgroundImage;
        }
        if (typeof window.getComputedStyle === 'function') {
            return window.getComputedStyle(button).backgroundImage || '';
        }
        return '';
    }

    /**
     * 画像ボタン要素群が描画されるまで待機する。
     * @param {number} timeoutMs
     * @param {number} intervalMs
     * @returns {Promise<NodeListOf<Element> | null>}
     */
    function waitForImageButtons(timeoutMs, intervalMs) {
        return new Promise((resolve) => {
            const startTime = Date.now();

            const check = () => {
                const buttons = document.querySelectorAll(IMAGE_BUTTON_SELECTOR);
                const hasRenderedImage =
                    buttons.length > 0 &&
                    Array.from(buttons).some(
                        (btn) => extractImageFilename(getButtonBackgroundImage(btn)) !== null
                    );

                if (hasRenderedImage) {
                    resolve(buttons);
                    return;
                }

                if (Date.now() - startTime >= timeoutMs) {
                    resolve(null);
                    return;
                }

                setTimeout(check, intervalMs);
            };

            check();
        });
    }

    /**
     * ファイル名が完全一致する画像ボタンを検索する。
     * @param {Iterable<Element>} buttons
     * @param {string} targetFilename
     * @returns {Element | null}
     */
    function findButtonByFilename(buttons, targetFilename) {
        const expected = targetFilename.toLowerCase();
        for (const button of buttons) {
            const filename = extractImageFilename(getButtonBackgroundImage(button));
            if (filename === expected) {
                return button;
            }
        }
        return null;
    }

    /**
     * 自動入力・ログイン処理を実行する。
     * @param {string[]} chars
     */
    async function runAutoLogin(chars) {
        const targetFilenames = chars.map(convertCharToFilename);
        if (targetFilenames.some((name) => name === null)) {
            console.warn(`${LOG_PREFIX} 設定値に不正な文字が含まれているため処理を中断しました。`);
            return;
        }

        const signature = computeSequenceSignature(chars);
        if (isInCooldown(signature)) {
            console.warn(`${LOG_PREFIX} 直前に同一設定で試行済みのため、無限ループ防止により自動操作を停止しました。`);
            return;
        }

        const buttons = await waitForImageButtons(WAIT_TIMEOUT_MS, WAIT_INTERVAL_MS);
        if (!buttons || buttons.length === 0) {
            console.error(`${LOG_PREFIX} 画像ボタンが見つかりませんでした。`);
            return;
        }

        // ページ側スクリプトのイベントバインド完了を少し待つ
        await new Promise((resolve) => setTimeout(resolve, STABILIZE_DELAY_MS));

        const refreshedButtons = document.querySelectorAll(IMAGE_BUTTON_SELECTOR);
        const buttonList = refreshedButtons.length > 0 ? refreshedButtons : buttons;

        let clickCount = 0;
        for (const filename of targetFilenames) {
            const targetButton = findButtonByFilename(buttonList, filename);
            if (!targetButton) {
                console.error(`${LOG_PREFIX} 対象の画像ボタンが見つかりませんでした。`);
                return;
            }
            targetButton.click();
            clickCount++;
        }

        if (clickCount === SEQUENCE_LENGTH) {
            recordAttempt(signature);
            setTimeout(() => {
                const loginButton = document.getElementById(LOGIN_BUTTON_ID);
                if (!loginButton) {
                    console.error(`${LOG_PREFIX} ログインボタンが見つかりませんでした。`);
                    return;
                }
                if (loginButton.disabled) {
                    console.warn(`${LOG_PREFIX} ログインボタンが無効状態のためクリックをスキップしました。`);
                    return;
                }
                loginButton.click();
            }, LOGIN_CLICK_DELAY_MS);
        }
    }

    chrome.storage.sync.get([STORAGE_KEY], (result) => {
        if (chrome.runtime.lastError) {
            console.error(`${LOG_PREFIX} 設定の読み込みに失敗しました。`);
            return;
        }

        const chars = result ? result[STORAGE_KEY] : null;
        if (!isValidSequence(chars)) {
            console.warn(`${LOG_PREFIX} 設定が未登録または不完全です。拡張アイコンから4文字を設定してください。`);
            return;
        }

        runAutoLogin(chars);
    });
})();
