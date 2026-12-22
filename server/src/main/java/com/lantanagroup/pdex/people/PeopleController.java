package com.lantanagroup.pdex.people;

import com.lantanagroup.pdex.login.LoginFilter;
import com.lantanagroup.pdex.providermembermatch.ProviderMatchGroups;
import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.jpa.api.dao.DaoRegistry;
import ca.uhn.fhir.jpa.searchparam.SearchParameterMap;
import ca.uhn.fhir.rest.api.SortSpec;
import ca.uhn.fhir.rest.api.server.SystemRequestDetails;
import ca.uhn.fhir.rest.param.TokenParam;
import ca.uhn.fhir.rest.param.UriParam;
import ca.uhn.fhir.util.FhirTerser;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.hl7.fhir.instance.model.api.IBase;
import org.hl7.fhir.instance.model.api.IBaseReference;
import org.hl7.fhir.instance.model.api.IBaseResource;
import org.hl7.fhir.instance.model.api.IIdType;
import org.hl7.fhir.instance.model.api.IPrimitiveType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Lists the Practitioner and Patient resources of this server for the person picker of the sign-in page, and the
 * provider Organizations with an NPI for the default values of the Provider Access card. A Practitioner names the
 * listed Organization that an active PractitionerRole links it to, so that the default subject of the card belongs to
 * the default organization. Also lists the payer Organizations with an NPI for the card of the payer. The read
 * runs in process with a SystemRequestDetails, so no token check applies to it. No exception leaves the method,
 * because the error dispatch of the container lets the frontend error view replace the response.
 */
@RestController
public class PeopleController {

	private static final Logger log = LoggerFactory.getLogger(PeopleController.class);

	private static final int LIMIT = 100;

	private static final String NPI_SYSTEM = "http://hl7.org/fhir/sid/us-npi";
	private static final String ORGANIZATION_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/organization-type";

	private static final MediaType PLAIN_TEXT = new MediaType("text", "plain", StandardCharsets.UTF_8);

	private final DaoRegistry daoRegistry;
	private final FhirTerser terser;
	private final boolean enabled;

	public PeopleController(
			DaoRegistry daoRegistry,
			FhirContext fhirContext,
			@Value("${app.login.people.enabled:false}") boolean enabled) {
		this.daoRegistry = daoRegistry;
		this.terser = fhirContext.newTerser();
		this.enabled = enabled;
	}

	@GetMapping("/auth/people")
	public ResponseEntity<Object> people(HttpServletRequest request) {
		if (!enabled) {
			return refuse(404, "The people list is not enabled");
		}
		if (!LoginFilter.hasProof(request)) {
			return refuse(403, "The request does not show that the app sent it");
		}
		try {
			List<Person> organizations = organizations("prov");
			Map<String, String> roles = roleOrganizations(organizations);
			List<Person> practitioners = read("Practitioner", "family", new SearchParameterMap()).stream()
					.map(resource -> new Person(id(resource), name(resource), npi(resource), roles.get(id(resource))))
					.toList();
			List<Person> patients = read("Patient", "family", new SearchParameterMap()).stream()
					.map(resource -> new Person(id(resource), name(resource), null, null))
					.toList();
			return ResponseEntity.ok(new People(practitioners, patients, organizations, payers()));
		} catch (RuntimeException e) {
			log.warn("The people list could not be read: {}", e.getClass().getName());
			return refuse(500, "The people of this server could not be read");
		}
	}

	/**
	 * The provider and the payer Organizations both have an NPI, so the search needs the type. The NPI check runs again
	 * in code, because a system-only token search does not exclude an identifier with a blank value.
	 */
	private List<Person> organizations(String type) {
		SearchParameterMap map = new SearchParameterMap();
		map.add("type", new TokenParam(ORGANIZATION_TYPE_SYSTEM, type));
		map.add("identifier", new TokenParam(NPI_SYSTEM, null));
		return read("Organization", "name", map).stream()
				.map(resource -> new Person(id(resource), name(resource), npi(resource), null))
				.filter(organization -> organization.npi() != null)
				.toList();
	}

	/**
	 * The card starts with the first payer, so the payer with the most treatment relationship lists comes first. Payers
	 * with an equal number stay in the order of their names. Only the first lists up to the read limit count.
	 */
	private List<Person> payers() {
		SearchParameterMap map = new SearchParameterMap();
		map.add("_profile", new UriParam(ProviderMatchGroups.TREATMENT_RELATIONSHIP_PROFILE));
		Map<String, Long> lists = read("Group", "_id", map).stream()
				.map(list -> referencedId(list, "managingEntity", "Organization"))
				.filter(Objects::nonNull)
				.collect(Collectors.groupingBy(payer -> payer, Collectors.counting()));
		return organizations("pay").stream()
				.sorted(Comparator.comparing((Person payer) -> lists.getOrDefault(payer.id(), 0L)).reversed())
				.toList();
	}

	/**
	 * Practitioner id to Organization id, from the active PractitionerRoles that name a listed Organization. The roles
	 * come sorted by _id and the first role wins, so the choice is the same on each call.
	 */
	private Map<String, String> roleOrganizations(List<Person> organizations) {
		Set<String> listed = organizations.stream().map(Person::id).collect(Collectors.toSet());
		Map<String, String> result = new HashMap<>();
		for (IBaseResource role : read("PractitionerRole", "_id", new SearchParameterMap())) {
			if ("false".equals(terser.getSinglePrimitiveValueOrNull(role, "active"))) {
				continue;
			}
			String practitioner = referencedId(role, "practitioner", "Practitioner");
			String organization = referencedId(role, "organization", "Organization");
			if (practitioner != null && listed.contains(organization)) {
				result.putIfAbsent(practitioner, organization);
			}
		}
		return result;
	}

	private String referencedId(IBaseResource resource, String path, String type) {
		return terser.getValues(resource, path).stream()
				.map(value -> ((IBaseReference) value).getReferenceElement())
				.filter(reference -> type.equals(reference.getResourceType()))
				.map(IIdType::getIdPart)
				.findFirst()
				.orElse(null);
	}

	private List<IBaseResource> read(String type, String sort, SearchParameterMap map) {
		if (!daoRegistry.isResourceTypeSupported(type)) {
			return List.of();
		}
		map.setSort(new SortSpec(sort));
		map.setCount(LIMIT);
		map.setLoadSynchronousUpTo(LIMIT);
		return daoRegistry.getResourceDao(type).search(map, new SystemRequestDetails()).getResources(0, LIMIT);
	}

	private static String id(IBaseResource resource) {
		return resource.getIdElement().getIdPart();
	}

	private String npi(IBaseResource resource) {
		return terser.getValues(resource, "identifier").stream()
				.filter(identifier -> NPI_SYSTEM.equals(terser.getSinglePrimitiveValueOrNull(identifier, "system")))
				.map(identifier -> terser.getSinglePrimitiveValueOrNull(identifier, "value"))
				.filter(value -> value != null && !value.isBlank())
				.findFirst()
				.orElse(null);
	}

	/**
	 * The text of the first name, else its given names and its family name, else the id. A blank part counts as absent.
	 * The name of an Organization is a string, not a HumanName.
	 */
	private String name(IBaseResource resource) {
		String id = id(resource);
		List<IBase> names = terser.getValues(resource, "name");
		if (names.isEmpty()) {
			return id;
		}
		IBase first = names.get(0);
		if (first instanceof IPrimitiveType<?> primitive) {
			String value = primitive.getValueAsString();
			return value == null || value.isBlank() ? id : value;
		}
		String text = terser.getSinglePrimitiveValueOrNull(first, "text");
		if (text != null && !text.isBlank()) {
			return text;
		}
		String parts = Stream.concat(
						terser.getValues(first, "given").stream()
								.map(given -> ((IPrimitiveType<?>) given).getValueAsString()),
						Stream.of(terser.getSinglePrimitiveValueOrNull(first, "family")))
				.filter(part -> part != null && !part.isBlank())
				.collect(Collectors.joining(" "));
		return parts.isEmpty() ? id : parts;
	}

	private static ResponseEntity<Object> refuse(int status, String reason) {
		return ResponseEntity.status(status).contentType(PLAIN_TEXT).body(reason);
	}

	record People(List<Person> practitioners, List<Person> patients, List<Person> organizations, List<Person> payers) {}

	@JsonInclude(JsonInclude.Include.NON_NULL)
	record Person(String id, String name, String npi, String organization) {}
}
