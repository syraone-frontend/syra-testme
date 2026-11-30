// Drifting colour mesh (DESIGN.md §6). Mount once near the root of the app.
// GSAP can tween the three blobs' transform for the slow-drift effect; it's
// safe to omit the motion (reduced-motion users get the static version).
import '../styles/mesh.css';

export function Mesh() {
  return (
    <div className="mesh" aria-hidden="true">
      <i className="mesh__a" />
      <i className="mesh__b" />
      <i className="mesh__c" />
    </div>
  );
}

export default Mesh;
</content>
