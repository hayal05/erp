// Viewport-relative positioning for the employee results overlay. Prefer the
// space below the search box; flip above it when the available area is larger.
export function employeeSearchPosition(rect, viewport) {
  const margin=6, gap=5, maxHeight=360;
  const leftEdge=viewport.left+margin, rightEdge=viewport.left+viewport.width-margin;
  const topEdge=viewport.top+margin, bottomEdge=viewport.top+viewport.height-margin;
  const width=Math.max(0,Math.min(Math.max(rect.width,300),rightEdge-leftEdge));
  const left=Math.max(leftEdge,Math.min(rect.left,rightEdge-width));
  const below=Math.max(0,bottomEdge-rect.bottom-gap),above=Math.max(0,rect.top-gap-topEdge);
  const flip=below<maxHeight&&above>below;
  const space=flip?above:below;
  // In very short visual viewports (for example an opened mobile keyboard),
  // still expose a usable scrollable list without shifting the form layout.
  if(space<96)return {left,width,top:topEdge,maxHeight:Math.max(0,Math.min(maxHeight,bottomEdge-topEdge)),above:false};
  return {left,width,top:flip?rect.top-gap:rect.bottom+gap,maxHeight:Math.min(maxHeight,space),above:flip};
}
