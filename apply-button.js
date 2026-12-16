/* Keep the submit button text-only, even if a translation adds a decorative arrow. */
document.addEventListener("DOMContentLoaded", function () {
  var submitButton = document.querySelector("#application-form button[type='submit']");
  if (!submitButton) return;
  var removeTrailingIcon = function () {
    var original = submitButton.textContent || "";
    var cleaned = original.replace(/[\s\uFE0E\uFE0F]*(?:\p{Extended_Pictographic}|\u2197|\u279A|\u279C|\u27A1|\u{1F855})+[\s\uFE0E\uFE0F]*$/u, "").trim();
    if (cleaned !== original.trim()) submitButton.textContent = cleaned;
  };
  removeTrailingIcon();
  new MutationObserver(removeTrailingIcon).observe(submitButton, { childList: true, characterData: true, subtree: true });
});
