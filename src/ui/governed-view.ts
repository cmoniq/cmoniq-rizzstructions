/**
 * The prompts of the rizzplays in the studio, as the browser sees them.
 *
 * The prompts of a rizzplay belong to the tool that governs them: the next compilation of
 * the deck writes them again, so an edit of them would be an edit that is lost without a
 * word. The studio shows them with the badge of their tool, and every control of the card
 * is disabled - the prompt is there to be seen, and it is not the user's to change.
 */
export const GOVERNED_VIEW = `
/**
 * The badge of a prompt of a rizzplay: the name of the tool that governs it.
 */
function governedBadge(tool) {
  return '<span class="governed-badge" title="This prompt belongs to ' + esc(tool) +
    '. Change it with the configuration of ' + esc(tool) + '.">governed by ' + esc(tool) + "</span>";
}

/**
 * The cards of the prompts of the rizzplays.
 *
 * The studio shows the prompts of the tools next to the prompts of the user, and it marks
 * the ones that are not his to change. A machine without a rizzplay shows nothing here.
 */
function renderGovernedPrompts() {
  const prompts = state.governed || [];
  if (!prompts.length) return "";
  let html = '<div class="row" style="margin-bottom:10px;">'
    + "<strong>Prompts of the governed tools (" + prompts.length + ")</strong>"
    + '<span class="muted">These prompts belong to the tools that govern them: the next '
    + "compilation writes them again, so the studio offers no way to change them.</span>"
    + "</div>";
  for (const prompt of prompts) {
    const forms = prompt.forms || {};
    html += '<div class="card governed-card" data-governed="' + esc(prompt.id) + '">'
      + '<div class="row" style="margin-bottom:8px;">'
      + '<input type="checkbox" disabled />'
      + '<input type="text" class="g-label" value="' + esc(prompt.label || "") + '" disabled'
      + ' style="max-width:260px;font-weight:600;" />'
      + '<input type="text" class="g-id" value="' + esc(prompt.id || "") + '" disabled'
      + ' style="max-width:300px;font-family:monospace;" />'
      + '<span class="muted">' + esc(prompt.kind || "") + "</span>"
      + governedBadge(prompt.tool)
      + '<span class="spacer"></span>'
      + '<button class="small danger g-del" disabled>Remove</button>'
      + "</div>"
      + '<div class="grid-2">'
      + '<div><label>Full form</label><textarea class="g-full" disabled>' + esc(forms.full || "") + "</textarea></div>"
      + '<div><label>Brief form</label><textarea class="g-brief" disabled>' + esc(forms.brief || "") + "</textarea></div>"
      + '<div><label>Nudge form</label><textarea class="g-nudge" disabled>' + esc(forms.nudge || "") + "</textarea></div>"
      + "</div>"
      + "</div>";
  }
  return html;
}
`
