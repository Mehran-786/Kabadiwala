// styleguide.js: fills the chip examples and wires the toast demo.
import { Kb } from './components.js';

document.addEventListener('DOMContentLoaded', async () => {
  await Kb.init();
  const statuses = ['open', 'accepted', 'on_the_way', 'arrived', 'weighed', 'disputed', 'completed', 'cancelled', 'expired', 'pending', 'approved', 'rejected'];
  document.getElementById('sg-chips').innerHTML = statuses.map(Kb.chip).join('');
  document.getElementById('sg-toast').addEventListener('click', () => Kb.toast('Saved. This is a toast message.'));
});
