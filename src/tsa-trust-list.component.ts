import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, PLATFORM_ID } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TsaTrustListService } from './services/tsa-trust-list.service';
import { Certificate } from './models/certificate.model';
import { X509Certificate, SubjectKeyIdentifierExtension, AuthorityKeyIdentifierExtension } from '@peculiar/x509';

type TrustListSortKey = 'entryDateDesc' | 'entryDateAsc' | 'nameAsc' | 'nameDesc' | 'orgAsc' | 'orgDesc';
// Restricts status filtering to the three explicit view modes; defaults to 'trusted' so revoked/untrusted anchors stay hidden unless requested.
type TrustListStatusFilter = 'trusted' | 'untrusted' | 'all';

@Component({
  selector: 'app-tsa-trust-list',
  template: `<div class="space-y-6">
  <!-- Filter Section -->
  <div class="bg-white dark:bg-slate-800 p-4 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700">
    <!-- Expanded from 2 to 3 columns so Filter by Status matches the existing filter dropdowns instead of a one-off control. -->
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <!-- Filter by Organization -->
      <div>
        <label for="organization-filter" class="block text-sm font-medium text-slate-700 dark:text-slate-300">Filter by Organization</label>
        <select 
          id="organization-filter"
          [ngModel]="selectedOrganization()"
          (ngModelChange)="onOrganizationChange($event)"
          class="mt-1 block w-full rounded-md border-slate-300 dark:border-slate-600 shadow-sm focus:border-slate-400 focus:ring focus:ring-slate-300 focus:ring-opacity-50 text-sm py-2 px-3 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200">
          <option value="">All Organizations</option>
          @for (org of organizations(); track org) {
            <option [value]="org">{{ org }}</option>
          }
        </select>
      </div>
      <!-- Filter by Status (defaults to Trusted so revoked/untrusted anchors are excluded unless explicitly selected) -->
      <div>
        <label for="status-filter" class="block text-sm font-medium text-slate-700 dark:text-slate-300">Filter by Status</label>
        <select 
          id="status-filter"
          [ngModel]="selectedStatus()"
          (ngModelChange)="onStatusChange($event)"
          class="mt-1 block w-full rounded-md border-slate-300 dark:border-slate-600 shadow-sm focus:border-slate-400 focus:ring focus:ring-slate-300 focus:ring-opacity-50 text-sm py-2 px-3 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200">
          <option value="trusted">Trusted</option>
          <option value="untrusted">Untrusted</option>
          <option value="all">All Statuses</option>
        </select>
      </div>
      <!-- Search by Name/Subject -->
      <div>
        <label for="search-filter" class="block text-sm font-medium text-slate-700 dark:text-slate-300">Search by Name/Subject</label>
        <input 
          type="text"
          id="search-filter"
          placeholder="Enter common name or subject..."
          [ngModel]="searchTerm()"
          (ngModelChange)="onSearchTermChange($event)"
          class="mt-1 block w-full rounded-md border-slate-300 dark:border-slate-600 shadow-sm focus:border-slate-400 focus:ring focus:ring-slate-300 focus:ring-opacity-50 text-sm py-2 px-3 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200"
        />
      </div>
    </div>
    <!-- Reset Button -->
    <div class="mt-4 flex justify-end">
        <button 
          (click)="resetFilters()"
          class="w-full sm:w-auto bg-slate-500 hover:bg-slate-600 dark:bg-slate-600 dark:hover:bg-slate-500 text-white font-semibold py-2 px-4 rounded-md shadow-sm transition-colors duration-200 text-sm disabled:bg-slate-300 dark:disabled:bg-slate-700 dark:disabled:text-slate-400 disabled:cursor-not-allowed"
          [disabled]="!isAnyFilterActive()">
          Reset Filters
        </button>
    </div>
  </div>

  <!-- Results Count & Sorting -->
  <div class="flex justify-between items-center my-4">
    <div class="text-sm text-slate-600 dark:text-slate-400">
      Showing <span class="font-semibold text-slate-700 dark:text-slate-200">{{ filteredCertificates().length }}</span> of <span class="font-semibold text-slate-700 dark:text-slate-200">{{ certificates().length }}</span> certificates.
    </div>
    <div class="flex items-center">
        <label for="sort-order" class="text-sm font-medium text-slate-700 dark:text-slate-300 mr-2 whitespace-nowrap">Sort results by</label>
        <select 
            id="sort-order"
            [ngModel]="sortOrder()"
            (ngModelChange)="onSortOrderChange($event)"
            class="block rounded-md border-slate-300 dark:border-slate-600 shadow-sm focus:border-slate-400 focus:ring focus:ring-slate-300 focus:ring-opacity-50 text-sm py-2 px-3 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-200">
            <option value="nameAsc">Name (A-Z)</option>
            <option value="nameDesc">Name (Z-A)</option>
            <option value="orgAsc">Organization (A-Z)</option>
            <option value="orgDesc">Organization (Z-A)</option>
            <option value="entryDateDesc">Entry Date (Newest First)</option>
            <option value="entryDateAsc">Entry Date (Oldest First)</option>
        </select>
    </div>
  </div>

  <!-- Certificates Grid -->
  <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
    @for (cert of filteredCertificates(); track cert.id) {
      <div class="bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700 p-6 flex flex-col hover:shadow-md hover:border-slate-300 dark:hover:border-slate-600 transition-shadow duration-200">
        <div class="flex-grow">
          <h2 class="text-lg font-bold text-slate-800 dark:text-slate-100">{{ cert.commonName }}</h2>
          <p class="text-slate-600 dark:text-slate-300 font-medium text-sm">{{ cert.organization }}</p>
          <!-- Surface trusted (green) vs untrusted (red) status directly on every grid card for at-a-glance trust state. -->
          <div class="mt-3 flex flex-wrap gap-2">
            <span
              class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border"
              [ngClass]="getStatusBadgeClass(cert)">
              {{ getStatusLabel(cert) }}
            </span>
          </div>
        </div>
        <div class="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700">
          <button (click)="selectCertificate(cert)" class="w-full bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-semibold py-2 px-4 rounded-md transition-colors duration-200">
            View Details
          </button>
        </div>
      </div>
    } @empty {
      <div class="col-span-1 md:col-span-2 lg:col-span-3 text-center py-12 bg-white dark:bg-slate-800 rounded-lg shadow-sm border border-slate-200 dark:border-slate-700">
        <p class="text-slate-500 dark:text-slate-400">No certificates match the current filters.</p>
      </div>
    }
  </div>

  <!-- Data Source Link -->
  <div class="text-center text-sm text-slate-500 dark:text-slate-400 mt-8">
    Retrieved from the
    <a 
      href="https://github.com/c2pa-org/conformance-public/blob/main/trust-list/C2PA-TSA-TRUST-LIST.pem"
      target="_blank" 
      rel="noopener noreferrer" 
      class="font-medium underline hover:text-slate-700 dark:hover:text-slate-200 transition-colors">
      C2PA <code class="font-mono">conformance-public</code> repository
    </a>.
  </div>
</div>

<!-- Details Modal -->
@if (selectedCertificate()) {
  @let cert = selectedCertificate()!;
  <div class="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50" (click)="closeModal()">
    <div class="bg-white dark:bg-slate-800 rounded-lg shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col" (click)="$event.stopPropagation()">
      <div class="p-6 border-b border-slate-200 dark:border-slate-700 sticky top-0 bg-white dark:bg-slate-800">
        <!-- Include right padding to clear the close button and display the color-coded status badge in the details header. -->
        <div class="pr-8">
          <div class="flex items-center gap-2.5 flex-wrap">
            <h3 class="text-2xl font-bold text-slate-800 dark:text-slate-100">{{ cert.commonName }}</h3>
            <span
              class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider border"
              [ngClass]="getStatusBadgeClass(cert)">
              {{ getStatusLabel(cert) }}
            </span>
          </div>
          <p class="text-slate-600 dark:text-slate-300 font-medium text-lg">{{ cert.organization }}</p>
        </div>
        <button (click)="closeModal()" class="absolute top-4 right-4 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 transition-colors">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
        </button>
      </div>
      <div class="p-6 space-y-6 overflow-y-auto">
        <!-- Trusted Entity Information -->
        <div class="space-y-4">
          <h4 class="font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 pb-2">Trusted Entity Information</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div>
              <p class="text-slate-500 dark:text-slate-400 font-medium">Name</p>
              <p class="text-slate-800 dark:text-slate-200 font-semibold">{{ cert.trustedEntityName }}</p>
            </div>
            @if (cert.trustedEntityEmail) {
              <div>
                <p class="text-slate-500 dark:text-slate-400 font-medium">Email</p>
                <a [href]="'mailto:' + cert.trustedEntityEmail" class="text-blue-600 dark:text-blue-400 hover:underline">{{ cert.trustedEntityEmail }}</a>
              </div>
            }
            @if (cert.trustedEntityUri) {
              <div class="md:col-span-2">
                <p class="text-slate-500 dark:text-slate-400 font-medium">Information URI</p>
                <a [href]="cert.trustedEntityUri" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline break-all">{{ cert.trustedEntityUri }}</a>
              </div>
            }
            @if (cert.trustedEntityAddress) {
              <div class="md:col-span-2">
                <p class="text-slate-500 dark:text-slate-400 font-medium">Address</p>
                <p class="text-slate-800 dark:text-slate-200">{{ cert.trustedEntityAddress }}</p>
              </div>
            }
          </div>
        </div>

        <!-- Service Information -->
        <div class="space-y-4">
          <h4 class="font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 pb-2">Service Information</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div>
              <p class="text-slate-500 dark:text-slate-400 font-medium">Service Name</p>
              <p class="text-slate-800 dark:text-slate-200 font-semibold">{{ cert.serviceName }}</p>
            </div>
            <div>
              <p class="text-slate-500 dark:text-slate-400 font-medium">Status</p>
              <!-- Dynamically color the Service Information status badge green for trusted and red for untrusted instead of hardcoding green. -->
              <span
                class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border"
                [ngClass]="getStatusBadgeClass(cert)">
                {{ getStatusLabel(cert) }}
              </span>
            </div>
            <div>
              <p class="text-slate-500 dark:text-slate-400 font-medium">Status Starting Time</p>
              <p class="text-slate-800 dark:text-slate-200">{{ cert.statusStartingTime | date:'medium' }}</p>
            </div>
          </div>
        </div>
        <!-- PEM Certificate -->
        <div class="space-y-4">
          <div class="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
            <h4 class="font-semibold text-slate-700 dark:text-slate-200">PEM Certificate</h4>
            <button (click)="copyPem(cert.pem)" class="text-xs bg-slate-200 dark:bg-slate-600 hover:bg-slate-300 dark:hover:bg-slate-500 text-slate-700 dark:text-slate-200 font-semibold py-1 px-2 rounded-md transition-colors">
              Copy
            </button>
          </div>
          <div>
            <pre class="text-xs text-slate-800 dark:text-slate-300 bg-slate-100 dark:bg-slate-900/50 p-3 rounded-md overflow-x-auto"><code>{{ cert.pem }}</code></pre>
          </div>
        </div>

        <!-- Decoded Certificate Details -->
        @if (decodedCertificate()) {
          @let decoded = decodedCertificate()!;
          <div class="space-y-4">
            <h4 class="font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 pb-2">Decoded Certificate Details</h4>
            
            @if (decoded.error) {
              <p class="text-red-500">{{ decoded.error }}</p>
            } @else {
              <div class="space-y-4 text-sm">
                <!-- Subject Information -->
                <div class="space-y-2">
                  <h5 class="font-semibold text-slate-600 dark:text-slate-300">Subject Information</h5>
                  <div class="bg-slate-100 dark:bg-slate-700 p-3 rounded-md space-y-2">
                    <div>
                      <p class="font-mono break-all"><strong>Subject:</strong> {{ decoded.subject }}</p>
                    </div>
                    <div>
                      <p class="font-mono break-all"><strong>Subject Key Identifier:</strong> {{ decoded.subjectKeyIdentifier }}</p>
                    </div>
                  </div>
                </div>

                <!-- Issuer Information -->
                <div class="space-y-2">
                  <h5 class="font-semibold text-slate-600 dark:text-slate-300">Issuer Information</h5>
                  <div class="bg-slate-100 dark:bg-slate-700 p-3 rounded-md space-y-2">
                    <div>
                      <p class="font-mono break-all"><strong>Issuer:</strong> {{ decoded.issuer }}</p>
                    </div>
                    <div>
                      <p class="font-mono break-all"><strong>Authority Key Identifier:</strong> {{ decoded.authorityKeyIdentifier }}</p>
                    </div>
                  </div>
                </div>

                <!-- Certificate Details -->
                <div class="space-y-2">
                  <h5 class="font-semibold text-slate-600 dark:text-slate-300">Certificate Details</h5>
                  <div class="bg-slate-100 dark:bg-slate-700 p-3 rounded-md space-y-2">
                    <div>
                      <p class="font-mono break-all"><strong>Serial Number:</strong> {{ decoded.serialNumber }}</p>
                    </div>
                    <div>
                      <p class="font-mono"><strong>Validity:</strong><br>
                        <strong>Not Before:</strong> {{ decoded.validity.notBefore | date:'medium' }}<br>
                        <strong>Not After:</strong> {{ decoded.validity.notAfter | date:'medium' }}
                      </p>
                    </div>
                    <div>
                      <p class="font-mono"><strong>Fingerprints:</strong><br>
                        <strong>SHA-1:</strong> {{ decoded.fingerprints.sha1 }}<br>
                        <strong>SHA-256:</strong> {{ decoded.fingerprints.sha256 }}
                      </p>
                    </div>
                  </div>
                </div>

                <!-- Key Details -->
                <div class="space-y-2">
                  <h5 class="font-semibold text-slate-600 dark:text-slate-300">Key Details</h5>
                  <div class="bg-slate-100 dark:bg-slate-700 p-3 rounded-md space-y-2">
                    <div>
                      <p class="font-mono"><strong>Key Algorithm:</strong> {{ decoded.keyDetails.keyAlgorithm }}</p>
                    </div>
                    <div>
                      <p class="font-mono"><strong>Signature Algorithm:</strong> {{ decoded.keyDetails.signatureAlgorithm }}</p>
                    </div>
                  </div>
                </div>
              </div>
            }
          </div>
        }
      </div>
      <div class="p-6 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-700 text-right rounded-b-lg sticky bottom-0">
        <button (click)="closeModal()" class="bg-slate-500 hover:bg-slate-600 dark:bg-slate-600 dark:hover:bg-slate-500 text-white font-semibold py-2 px-4 rounded-md shadow-sm transition-colors duration-200">
          Close
        </button>
      </div>
    </div>
  </div>
}`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, FormsModule],
})
export class TsaTrustListComponent {
  private tsaTrustListService = inject(TsaTrustListService);
  private platformId = inject(PLATFORM_ID);

  private lockScrollEffect = effect(() => {
    if (isPlatformBrowser(this.platformId)) {
      if (this.selectedCertificate()) {
        document.body.classList.add('overflow-hidden');
      } else {
        document.body.classList.remove('overflow-hidden');
      }
    }
  });

  // Canonical C2PA LoTE ServiceStatus URI for active trusted anchors per c2pa-trust-list-extensions.schema.json.
  private static readonly TRUSTED_SERVICE_STATUS = 'http://c2pa.org/conformance/trust-list/trusted';

  certificates = this.tsaTrustListService.certificates;
  selectedOrganization = signal('');
  // Default to 'trusted' so revoked/untrusted anchors are hidden unless the user explicitly chooses Untrusted or All Statuses.
  selectedStatus = signal<TrustListStatusFilter>('trusted');
  searchTerm = signal('');
  sortOrder = signal<TrustListSortKey>('nameAsc');
  selectedCertificate = signal<Certificate | null>(null);
  decodedCertificate = signal<any | null>(null);

  isTrusted(cert: Certificate): boolean {
    // Fail closed: only the canonical C2PA trusted status URI counts as trusted; untrusted, missing, or unknown statuses are treated as untrusted.
    const normalized = (cert.serviceStatus || '').trim().replace(/\/+$/, '').toLowerCase();
    return normalized === TsaTrustListComponent.TRUSTED_SERVICE_STATUS ||
           normalized === 'https://c2pa.org/conformance/trust-list/trusted';
  }

  getStatusLabel(cert: Certificate): string {
    // Format the trailing URI segment (e.g. ".../trusted" -> "Trusted", ".../untrusted" -> "Untrusted"), falling back to "Untrusted" if absent.
    const normalized = (cert.serviceStatus || '').trim().replace(/\/+$/, '');
    const segment = normalized.split('/').pop()?.trim();
    if (!segment) {
      return 'Untrusted';
    }
    return segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase();
  }

  getStatusBadgeClass(cert: Certificate): string {
    // Use green badge classes for trusted anchors and red badge classes for untrusted/revoked anchors across both light and dark themes.
    return this.isTrusted(cert)
      ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 border-green-200 dark:border-green-800'
      : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800';
  }

  organizations = computed(() => {
    const status = this.selectedStatus();
    // Scope organization options to certificates matching the active status filter so revoked-only TSAs do not appear in the dropdown under the default Trusted view.
    const matchingCerts = this.certificates().filter(cert => {
      if (status === 'trusted') return this.isTrusted(cert);
      if (status === 'untrusted') return !this.isTrusted(cert);
      return true;
    });
    const orgSet = new Set(matchingCerts.map(c => c.organization));
    // Keep any already-selected organization in the list so switching status preserves conjunctive AND filtering without leaving a blank select value.
    const currentOrg = this.selectedOrganization();
    if (currentOrg) {
      orgSet.add(currentOrg);
    }
    // Fix: Explicitly type sort callback parameters to resolve 'unknown' type error.
    return [...orgSet].sort((a: string, b: string) => a.localeCompare(b));
  });

  filteredCertificates = computed(() => {
    const org = this.selectedOrganization();
    const status = this.selectedStatus();
    const term = this.searchTerm().toLowerCase();
    const sort = this.sortOrder();

    let filtered = this.certificates();

    // Apply service status filter first so non-trusted anchors are excluded whenever Status is 'trusted' (default).
    if (status === 'trusted') {
      filtered = filtered.filter(cert => this.isTrusted(cert));
    } else if (status === 'untrusted') {
      filtered = filtered.filter(cert => !this.isTrusted(cert));
    }

    if (org) {
      filtered = filtered.filter(cert => cert.organization === org);
    }

    if (term) {
      filtered = filtered.filter(cert => 
        cert.commonName.toLowerCase().includes(term) ||
        cert.subject.toLowerCase().includes(term)
      );
    }

    // Sort the filtered results
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case 'entryDateDesc':
          return new Date(b.statusStartingTime).getTime() - new Date(a.statusStartingTime).getTime();
        case 'entryDateAsc':
          return new Date(a.statusStartingTime).getTime() - new Date(b.statusStartingTime).getTime();
        case 'nameAsc':
          return a.commonName.localeCompare(b.commonName);
        case 'nameDesc':
          return b.commonName.localeCompare(a.commonName);
        case 'orgAsc':
          return a.organization.localeCompare(b.organization) || a.commonName.localeCompare(b.commonName);
        case 'orgDesc':
          return b.organization.localeCompare(a.organization) || a.commonName.localeCompare(b.commonName);
        default:
          return 0;
      }
    });
  });

  isAnyFilterActive = computed(() => {
    // Treat any non-default status selection ('untrusted' or 'all') as an active filter so Reset Filters can restore the default Trusted view.
    return this.selectedOrganization() !== '' ||
           this.selectedStatus() !== 'trusted' ||
           this.searchTerm() !== '';
  });
  
  onOrganizationChange(org: string): void {
    this.selectedOrganization.set(org);
  }

  onStatusChange(status: TrustListStatusFilter): void {
    this.selectedStatus.set(status);
  }

  onSearchTermChange(term: string): void {
    this.searchTerm.set(term);
  }

  onSortOrderChange(sort: TrustListSortKey): void {
    this.sortOrder.set(sort);
  }

  resetFilters(): void {
    this.selectedOrganization.set('');
    // Restore the default Trusted-only status view when filters are reset.
    this.selectedStatus.set('trusted');
    this.searchTerm.set('');
    this.sortOrder.set('nameAsc');
  }

  selectCertificate(certificate: Certificate): void {
    this.selectedCertificate.set(certificate);
    this.decodedCertificate.set(null);
    this.decodeCertificate(certificate.pem);
  }

  closeModal(): void {
    this.selectedCertificate.set(null);
    this.decodedCertificate.set(null);
  }

  copyPem(pem: string): void {
    navigator.clipboard.writeText(pem).catch(err => console.error('Failed to copy PEM:', err));
  }

  private arrayBufferToHex(buffer: ArrayBuffer): string {
    return Array.from(new Uint8Array(buffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }

  private reorderDn(dn: string): string {
    const commaPlaceholder = '##COMMA##';
    const parts = dn.replace(/\\,/g, commaPlaceholder).split(',').map(p => p.trim().replace(new RegExp(commaPlaceholder, 'g'), ','));
    const order = ['CN', 'O', 'OU'];
    const ordered: (string | undefined)[] = new Array(order.length);
    const remaining: string[] = [];

    for (const p of parts) {
        const firstEqual = p.indexOf('=');
        if (firstEqual === -1) {
            remaining.push(p);
            continue;
        }
        const key = p.substring(0, firstEqual);
        const index = order.indexOf(key);
        if (index !== -1) {
            ordered[index] = p;
        } else {
            remaining.push(p);
        }
    }

    return ordered.filter(Boolean).concat(remaining).join(', ');
  }

  async decodeCertificate(pem: string) {
    try {
      const cert = new X509Certificate(pem);

      const cryptoKey = await cert.publicKey.export();

      const keyAlgorithm = cryptoKey.algorithm;

      let keyAlgorithmString = 'N/A';
      if (keyAlgorithm.name.toUpperCase().includes('RSA')) {
        keyAlgorithmString = `${keyAlgorithm.name} ${(keyAlgorithm as any).modulusLength} bits`;
      } else if (keyAlgorithm.name.toUpperCase().includes('EC')) {
        keyAlgorithmString = `${keyAlgorithm.name} ${(keyAlgorithm as any).namedCurve}`;
      }

      const signatureAlgorithm = cert.signatureAlgorithm;
      const signatureAlgorithmString = `${signatureAlgorithm.name} with ${signatureAlgorithm.hash.name}`;

      const subjectKeyIdentifierExt = cert.extensions.find(ext => ext instanceof SubjectKeyIdentifierExtension) as SubjectKeyIdentifierExtension | undefined;
      const subjectKeyIdentifier = subjectKeyIdentifierExt ? this.arrayBufferToHex(subjectKeyIdentifierExt.value) : 'N/A';

      const authorityKeyIdentifierExt = cert.extensions.find(ext => ext instanceof AuthorityKeyIdentifierExtension) as AuthorityKeyIdentifierExtension | undefined;
      const authorityKeyIdentifier = authorityKeyIdentifierExt ? this.arrayBufferToHex(authorityKeyIdentifierExt.value) : 'N/A';

      const sha1Thumbprint = await cert.getThumbprint('SHA-1');
      const sha256Thumbprint = await cert.getThumbprint('SHA-256');

      this.decodedCertificate.set({
        subject: this.reorderDn(cert.subject),
        issuer: this.reorderDn(cert.issuer),
        serialNumber: cert.serialNumber,
        subjectKeyIdentifier,
        authorityKeyIdentifier,
        fingerprints: {
          sha1: this.arrayBufferToHex(sha1Thumbprint),
          sha256: this.arrayBufferToHex(sha256Thumbprint),
        },
        validity: {
          notBefore: cert.notBefore,
          notAfter: cert.notAfter,
        },
        keyDetails: {
          keyAlgorithm: keyAlgorithmString,
          signatureAlgorithm: signatureAlgorithmString,
        },
      });
    } catch (error) {
      console.error('Failed to decode certificate:', error);
      this.decodedCertificate.set({ error: 'Failed to decode certificate.' });
    }
  }
}
